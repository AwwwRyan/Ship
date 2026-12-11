import { useId, useState, type FormEvent } from 'react';
import { DEMO_REPO, message, parseRepoUrl } from '@ship/shared';
import { ApiRefusal } from '../api';
import { MoreOptions, type RepoOptions } from './MoreOptions';
import { Notice } from './Notice';
import './RepoForm.css';

export interface RepoSubmit extends RepoOptions {
  url: string;
}

// Refusals about the URL itself mark the input invalid; the rest only show the notice.
const URL_REFUSALS = new Set(['BAD_REPO_URL', 'REPO_NOT_FOUND', 'REPO_TOO_LARGE']);

export function RepoForm({
  onSubmit,
}: {
  /** Resolves once shipped; an ApiRefusal is shown under the form. */
  onSubmit: (value: RepoSubmit) => Promise<void>;
}) {
  const [url, setUrl] = useState<string>(DEMO_REPO.url);
  const [options, setOptions] = useState<RepoOptions>({ branch: '', root: '' });
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<ApiRefusal | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setRefusal(null);
    if (!parseRepoUrl(url)) {
      setError(message('BAD_REPO_URL'));
      return;
    }
    setError(null);
    setBusy(true);
    onSubmit({ url: url.trim(), ...options })
      .catch((err: unknown) => setRefusal(err instanceof ApiRefusal ? err : new ApiRefusal('NETWORK', String(err))))
      .finally(() => setBusy(false));
  }

  const invalid = !!error || (refusal !== null && URL_REFUSALS.has(refusal.code));

  return (
    <form className="repo" onSubmit={submit}>
      <label className="caps repo__label" htmlFor={`${id}-url`}>
        Public repository
      </label>
      <div className="repo__row">
        <input
          id={`${id}-url`}
          className="repo__input"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setError(null);
            setRefusal(null);
          }}
          aria-invalid={invalid || undefined}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          aria-describedby={error ? `${id}-error ${id}-help` : `${id}-help`}
        />
        <button className="ship-button" type="submit" aria-disabled={busy || undefined}>
          {busy ? 'Shipping' : 'Ship it'}
        </button>
      </div>
      {error && (
        <p className="repo__error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      {refusal && <Notice error={refusal} />}
      <p className="repo__help" id={`${id}-help`}>
        No account needed for public repos.{' '}
        <button
          className="repo__demo"
          type="button"
          onClick={() => {
            setUrl(DEMO_REPO.url);
            setError(null);
            setRefusal(null);
          }}
        >
          Use the demo repo
        </button>
      </p>
      <MoreOptions value={options} onChange={setOptions} />
    </form>
  );
}
