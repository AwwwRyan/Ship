import { useEffect, useRef, useState } from 'react';
import './ConfirmScuttle.css';

/** Native modal dialog with the SPEC 10 copy; Escape and "Keep it" cancel. */
export function ConfirmScuttle({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setError(null);
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="confirm"
      aria-labelledby="confirm-title"
      onClose={onCancel}
    >
      <h2 className="confirm__title" id="confirm-title">
        Scuttle this site?
      </h2>
      <p className="confirm__text">Delete this site now? This can't be undone.</p>
      {error && (
        <p className="confirm__error" role="alert">
          {error}
        </p>
      )}
      <div className="confirm__actions">
        <button className="confirm__keep" type="button" onClick={onCancel} autoFocus>
          Keep it
        </button>
        <button
          className="confirm__scuttle"
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            onConfirm()
              .catch((err: unknown) => setError((err as Error).message))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? 'Scuttling' : 'Scuttle it'}
        </button>
      </div>
    </dialog>
  );
}
