import { useId, useState, type FormEvent } from 'react';
import { DEMO_REPO } from '@ship/shared';
import { MoreOptions, type RepoOptions } from './MoreOptions';
import './RepoForm.css';

export interface RepoSubmit extends RepoOptions {
  url: string;
}

export function RepoForm({
  onSubmit,
}: {
  onSubmit: (value: RepoSubmit) => void;
}) {
  const [url, setUrl] = useState<string>(DEMO_REPO.url);
  const [options, setOptions] = useState<RepoOptions>({ branch: '', root: '' });
  const id = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ url: url.trim(), ...options });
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
          onChange={(e) => setUrl(e.target.value)}
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          aria-describedby={`${id}-help`}
        />
        <button className="ship-button" type="submit">
          Ship it
        </button>
      </div>
      <p className="repo__help" id={`${id}-help`}>
        No account needed for public repos.{' '}
        <button
          className="repo__demo"
          type="button"
          onClick={() => setUrl(DEMO_REPO.url)}
        >
          Use the demo repo
        </button>
      </p>
      <MoreOptions value={options} onChange={setOptions} />
    </form>
  );
}
