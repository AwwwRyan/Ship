import { useEffect, useId, useState, type FormEvent } from 'react';
import type { GitHubReposResponse } from '@ship/shared';
import { ApiRefusal, getGitHubRepos, logout } from '../api';
import { MoreOptions, type RepoOptions } from './MoreOptions';
import { Notice } from './Notice';
import './RepoForm.css';
import './GitHubPicker.css';

export interface GitHubSubmit extends RepoOptions {
  repo: string;
}

type State =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'signed-out' }
  | { kind: 'error'; error: ApiRefusal }
  | ({ kind: 'ready' } & GitHubReposResponse);

const asRefusal = (err: unknown) => (err instanceof ApiRefusal ? err : new ApiRefusal('NETWORK', String(err)));

/** The GitHub tab (SPEC 3.2): Connect GitHub, then a filter over the account's public repos and the repo options. */
export function GitHubPicker({
  active,
  onSubmit,
  connectFailed,
}: {
  /** The tab is showing. Nothing loads until it first is, so most visits never ask (and log a 401). */
  active: boolean;
  /** Resolves once shipped; an ApiRefusal is shown under the form. */
  onSubmit: (value: GitHubSubmit) => Promise<void>;
  /** Back from GitHub without a session (denied, or the state check failed). */
  connectFailed?: boolean;
}) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [options, setOptions] = useState<RepoOptions>({ branch: '', root: '' });
  const [refusal, setRefusal] = useState<ApiRefusal | null>(null);
  const [busy, setBusy] = useState(false);
  const [loads, setLoads] = useState(0);
  const id = useId();

  const [opened, setOpened] = useState(active);
  if (active && !opened) setOpened(true);

  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    getGitHubRepos()
      .then((result) => {
        if (cancelled) return;
        if (result === 'off' || result === 'signed-out') return setState({ kind: result });
        setState({ kind: 'ready', ...result });
        // The most recently pushed repo is the likeliest pick.
        setSelected((current) => current ?? result.repos[0]?.name ?? null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ kind: 'error', error: asRefusal(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [loads, opened]);

  function retry() {
    setState({ kind: 'loading' });
    setLoads((n) => n + 1);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !selected) return;
    setRefusal(null);
    setBusy(true);
    onSubmit({ repo: selected, ...options })
      .catch((err: unknown) => {
        const refusal = asRefusal(err);
        // The session ran out between loading the list and shipping.
        if (refusal.code === 'NOT_CONNECTED') setState({ kind: 'signed-out' });
        else setRefusal(refusal);
      })
      .finally(() => setBusy(false));
  }

  function signOut() {
    logout()
      .then(() => {
        setSelected(null);
        setRefusal(null);
        setState({ kind: 'signed-out' });
      })
      .catch((err: unknown) => setRefusal(asRefusal(err)));
  }

  if (state.kind === 'loading')
    return (
      <div className="github-panel" aria-busy="true">
        <p className="picker__status">Checking for a GitHub connection…</p>
      </div>
    );

  if (state.kind === 'off')
    return (
      <div className="github-panel">
        <p>Connect GitHub isn't set up on this server. Paste a public repo in the Repo URL tab instead.</p>
      </div>
    );

  if (state.kind === 'error')
    return (
      <div className="github-panel">
        <Notice error={state.error} />
        <button className="picker__link" type="button" onClick={retry}>
          Try again
        </button>
      </div>
    );

  if (state.kind === 'signed-out')
    return (
      <div className="github-panel">
        <p>
          Connect GitHub to pick one of your public repos. Ship only learns your username; it never asks for repo
          access.
        </p>
        {connectFailed && (
          <div className="notice" role="alert">
            <p>GitHub didn't connect. Try again.</p>
          </div>
        )}
        <a className="github-panel__connect" href="/api/auth/github/start">
          Connect GitHub
        </a>
      </div>
    );

  const query = filter.trim().toLowerCase();
  const shown = state.repos.filter((r) => r.name.toLowerCase().includes(query));

  return (
    <form className="picker" onSubmit={submit}>
      <p className="picker__account">
        Connected as <strong>@{state.login}</strong>
        <span aria-hidden="true"> · </span>
        <button className="picker__link" type="button" onClick={signOut}>
          Sign out
        </button>
      </p>

      {state.repos.length === 0 ? (
        <p className="picker__empty">
          @{state.login} has no public repos yet. Push one to GitHub, or paste any public repo in the Repo URL tab.
        </p>
      ) : (
        <>
          <div className="picker__head">
            <label className="caps picker__label" htmlFor={`${id}-filter`}>
              Your public repos
            </label>
            <span className="picker__count" aria-live="polite">
              {query ? `${shown.length} of ${state.repos.length}` : `${state.repos.length} ${state.repos.length === 1 ? 'repo' : 'repos'}`}
            </span>
          </div>
          <input
            id={`${id}-filter`}
            className="picker__filter"
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by name"
            aria-controls={`${id}-list`}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <ul className="picker__list" id={`${id}-list`} aria-label="Repos">
            {shown.map((repo) => (
              <li key={repo.name}>
                <button
                  className="picker__repo"
                  type="button"
                  aria-pressed={repo.name === selected}
                  onClick={() => {
                    setSelected(repo.name);
                    setRefusal(null);
                  }}
                >
                  <span className="picker__name">{repo.name}</span>
                  {repo.description && <span className="picker__desc">{repo.description}</span>}
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="picker__none">No repos match “{filter.trim()}”.</li>}
          </ul>
        </>
      )}

      <div className="repo__row">
        <output className="picker__selected" aria-live="polite">
          {selected ? `${state.login}/${selected}` : 'Pick a repo'}
        </output>
        <button className="ship-button" type="submit" disabled={!selected} aria-disabled={busy || undefined}>
          {busy ? 'Shipping' : 'Ship it'}
        </button>
      </div>
      {refusal && <Notice error={refusal} />}
      <MoreOptions value={options} onChange={setOptions} />
    </form>
  );
}
