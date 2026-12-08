import { useId, useState, type DragEvent, type FormEvent } from 'react';
import { message, ZIP_MAX_BYTES } from '@ship/shared';
import './ZipForm.css';

export interface ZipSubmit {
  name: string;
  file: File;
}

const nameFromFile = (file: File) => file.name.replace(/\.zip$/i, '');
// Phones can't drag files in, so the drop zone says "choose" there.
const touch = matchMedia('(pointer: coarse)').matches;

/** Pick or drop a zip (SPEC 3.3). Size and type are checked here too, so a bad file never uploads. */
export function ZipForm({
  onSubmit,
}: {
  onSubmit: (value: ZipSubmit) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const id = useId();

  function choose(next: File | undefined) {
    setDragging(false);
    if (!next) return;
    if (!/\.zip$/i.test(next.name)) {
      setFile(null);
      setError(message('ZIP_INVALID'));
      return;
    }
    if (next.size > ZIP_MAX_BYTES) {
      setFile(null);
      setError(message('ZIP_TOO_LARGE'));
      return;
    }
    setError(null);
    setFile(next);
    if (!nameEdited) setName(nameFromFile(next));
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    choose(event.dataTransfer.files[0]);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (file) onSubmit({ name: name.trim(), file });
  }

  return (
    <form className="zip" onSubmit={submit}>
      <label
        className="zip__drop"
        data-dragging={dragging || undefined}
        data-invalid={error ? true : undefined}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <input
          className="visually-hidden"
          type="file"
          accept=".zip,application/zip"
          aria-describedby={`${id}-zip-help`}
          aria-invalid={error ? true : undefined}
          onChange={(e) => choose(e.target.files?.[0])}
        />
        <span className="zip__title">
          {file ? file.name : touch ? 'Choose a zip' : 'Drop a zip here'}
        </span>
        <span className="zip__hint" id={`${id}-zip-help`}>
          {file
            ? `${(file.size / 1024 / 1024).toFixed(1)} MB · choose another`
            : touch
              ? 'Tap to pick a file · up to 10 MB'
              : 'or choose a file · up to 10 MB'}
        </span>
      </label>
      {error && (
        <p className="zip__error" role="alert">
          {error}
        </p>
      )}
      <label className="caps zip__label" htmlFor={`${id}-name`}>
        Project name
      </label>
      <div className="zip__row">
        <input
          id={`${id}-name`}
          className="zip__name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setNameEdited(true);
          }}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
        />
        <button
          className="ship-button"
          type="submit"
          disabled={!file}
          aria-describedby={file ? undefined : `${id}-zip-help`}
        >
          Ship it
        </button>
      </div>
    </form>
  );
}
