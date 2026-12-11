import { useId, useState, type FormEvent } from 'react';
import { DEMO_REPO, message, parseRepoUrl } from '@ship/shared';
import { MoreOptions, type RepoOptions } from './MoreOptions';
import './Notice.css';
import './RepoForm.css';

export interface RepoSubmit extends RepoOptions {
  url: string;
}

export function RepoForm() {
  const [url, setUrl] = useState<string>(DEMO_REPO.url);
  const [options, setOptions] = useState<RepoOptions>({ branch: '', root: '' });
  const [error, setError] = useState<string | null>(null);
  const [comingNext, setComingNext] = useState(false);
  const id = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!parseRepoUrl(url)) {
      setComingNext(false);
      setError(message('BAD_REPO_URL'));
      return;
    }
    setError(null);
    // shortcut: repo deploys land in M6; until then say so plainly instead of pretending.
    setComingNext(true);
  }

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
            setComingNext(false);
          }}
          aria-invalid={error ? true : undefined}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          aria-describedby={error ? `${id}-error ${id}-help` : `${id}-help`}
        />
        <button className="ship-button" type="submit">
          Ship it
        </button>
      </div>
      {error && (
        <p className="repo__error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
      {comingNext && (
        <div className="notice" role="status">
          <p>
            Repo deploys come next. Until then, download the repo as a zip and ship it from the
            Upload zip tab.
          </p>
        </div>
      )}
      <p className="repo__help" id={`${id}-help`}>
        No account needed for public repos.{' '}
        <button
          className="repo__demo"
          type="button"
          onClick={() => {
            setUrl(DEMO_REPO.url);
            setError(null);
          }}
        >
          Use the demo repo
        </button>
      </p>
      <MoreOptions value={options} onChange={setOptions} />
    </form>
  );
}
