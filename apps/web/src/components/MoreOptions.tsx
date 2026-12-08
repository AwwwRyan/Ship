import { useId, useState } from 'react';
import './MoreOptions.css';

export interface RepoOptions {
  branch: string;
  root: string;
}

/** Disclosure with branch and root folder (SPEC 3.1). */
export function MoreOptions({
  value,
  onChange,
}: {
  value: RepoOptions;
  onChange: (value: RepoOptions) => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <div className="more">
      <button
        className="more__toggle caps"
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen(!open)}
      >
        More options
        <svg
          className="more__chevron"
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
        >
          <path
            d="M1 3.5 5 7.5 9 3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
          />
        </svg>
      </button>
      {open && (
        <div className="more__panel" id={`${id}-panel`}>
          <div className="more__field">
            <label className="caps" htmlFor={`${id}-branch`}>
              Branch
            </label>
            <input
              id={`${id}-branch`}
              className="more__input"
              value={value.branch}
              onChange={(e) => onChange({ ...value, branch: e.target.value })}
              placeholder="default branch"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          </div>
          <div className="more__field">
            <label className="caps" htmlFor={`${id}-root`}>
              Root folder
            </label>
            <input
              id={`${id}-root`}
              className="more__input"
              value={value.root}
              onChange={(e) => onChange({ ...value, root: e.target.value })}
              placeholder="repo root"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
            />
          </div>
        </div>
      )}
    </div>
  );
}
