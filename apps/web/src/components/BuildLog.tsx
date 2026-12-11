import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LineEvent, PublicDeployment } from '@ship/shared';
import './BuildLog.css';

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (at: number) => {
  const d = new Date(at);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

const IN_PROGRESS = new Set(['queued', 'fetching', 'installing', 'building', 'publishing']);

/** One sentence for the polite live region: changes only when the status does, never per line. */
function statusText(d: PublicDeployment | null, waiting?: 'memory'): string {
  if (!d) return 'Connecting';
  switch (d.status) {
    case 'queued':
      return waiting === 'memory'
        ? 'Queued · waiting for memory'
        : d.queuePosition
          ? `Queued · #${d.queuePosition} in line`
          : 'Queued';
    case 'fetching':
      return 'Fetching the source';
    case 'installing':
      return 'Installing dependencies';
    case 'building':
      return 'Building';
    case 'publishing':
      return 'Publishing';
    case 'live':
      return 'Live';
    case 'failed':
      return d.error?.step ? `Failed at ${d.error.step}` : 'Failed';
    case 'departed':
      return 'Departed';
    case 'scuttled':
      return 'Scuttled';
  }
}

export function BuildLog({
  deployment,
  waiting,
  lines,
}: {
  deployment: PublicDeployment | null;
  waiting?: 'memory';
  lines: LineEvent[];
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);
  const running = !!deployment && IN_PROGRESS.has(deployment.status);
  const failedStep = deployment?.status === 'failed' ? (deployment.error?.step ?? null) : null;

  // Follow new lines while the reader is at the bottom.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned) el.scrollTop = el.scrollHeight;
  }, [lines.length, pinned]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < 24);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <section className="log" aria-labelledby="log-title" data-running={running || undefined}>
      <header className="log__head">
        <h2 className="log__title" id="log-title">
          <span className="log__dot" aria-hidden="true" />
          build log
        </h2>
        <p className="log__status" aria-live="polite">
          {statusText(deployment, waiting)}
        </p>
        <p className="log__resources">512 MB · 1 cpu · no network during build</p>
      </header>
      <div className="log__body" ref={scroller} tabIndex={0} aria-label="Build log lines">
        {lines.length === 0 ? (
          <p className="log__empty">
            {deployment?.status === 'queued' ? 'Waiting for the build to start.' : 'No log lines yet.'}
          </p>
        ) : (
          <ol className="log__lines">
            {lines.map((line, i) => {
              const last = i === lines.length - 1;
              return (
                <li
                  key={line.seq}
                  className="log__line"
                  data-current={(running && last) || undefined}
                  data-failed={(failedStep !== null && line.step === failedStep) || undefined}
                  data-error={(failedStep !== null && last) || undefined}
                >
                  <time className="log__time" dateTime={new Date(line.at).toISOString()}>
                    {clock(line.at)}
                  </time>
                  <span className="log__step">{line.step}</span>
                  <span className="log__text">
                    {line.text}
                    {running && last && <span className="log__cursor" aria-hidden="true" />}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {!pinned && (
        <button
          className="log__jump"
          type="button"
          onClick={() => {
            const el = scroller.current;
            if (el) el.scrollTop = el.scrollHeight;
            setPinned(true);
          }}
        >
          Jump to latest
        </button>
      )}
    </section>
  );
}
