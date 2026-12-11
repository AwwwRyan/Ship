import { useEffect, useState } from 'react';
import { FINAL_HOUR_MS, QUEUE_WAIT_PER_POSITION_MS, type Framework, type PublicDeployment } from '@ship/shared';
import { scuttle } from '../api';
import { BuildLog } from '../components/BuildLog';
import { ConfirmScuttle } from '../components/ConfirmScuttle';
import { Countdown } from '../components/Countdown';
import { goHome, Header } from '../components/Header';
import { ManifestLabel } from '../components/ManifestLabel';
import { useDeployment } from '../hooks/useDeployment';
import { getToken } from '../tokens';
import './Deployment.css';

const CARGO: Record<Framework, string> = {
  static: 'Plain static',
  vite: 'Vite',
  cra: 'Create React App',
  next: 'Next.js',
};
const ENDED = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const IN_PROGRESS = new Set(['queued', 'fetching', 'installing', 'building', 'publishing']);

/** The sites domain as shown under the label: the URL's host without the label. */
const domainOf = (d: PublicDeployment) => new URL(d.url).host.slice(d.label.length + 1);

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export function Deployment({ id, onRetryZip }: { id: string; onRetryZip: (name: string) => void }) {
  const { deployment: d, lines, clockOffset, notFound, update } = useDeployment(id);
  const now = useNow(30_000);
  const [confirming, setConfirming] = useState(false);
  const token = getToken(id);

  useEffect(() => {
    document.title = d ? `${d.label} · Ship` : 'Shipment · Ship';
  }, [d]);

  if (notFound) return <Missing />;

  const running = !!d && IN_PROGRESS.has(d.status);
  const finalHour = d?.status === 'live' && !!d.expiresAt && d.expiresAt - (now + clockOffset) < FINAL_HOUR_MS;

  return (
    <>
      <Header compact />
      <main id="main" tabIndex={-1} className="shipment">
        <h1 className="visually-hidden">Shipment {d?.label ?? id.toUpperCase()}</h1>
        <div className="shipment__inner">
          <div className="shipment__label">
            {d ? (
              <ManifestLabel
                id={d.id}
                label={d.label}
                sitesDomain={domainOf(d)}
                origin={d.origin}
                branch={d.sourceType === 'zip' ? null : (d.branch ?? 'default')}
                cargo={d.framework ? CARGO[d.framework] : running ? 'Detecting' : 'Unknown'}
                build={
                  d.framework === 'static'
                    ? 'No build step'
                    : d.framework && d.framework !== 'next'
                      ? 'Sealed · no network'
                      : running
                        ? 'Pending'
                        : 'None'
                }
                status={d.status}
                queuePosition={d.queuePosition}
                finalHour={finalHour}
                active={running}
                departs={
                  d.status === 'live' && d.expiresAt ? (
                    <Countdown expiresAt={d.expiresAt} clockOffset={clockOffset} />
                  ) : (d.status === 'departed' || d.status === 'scuttled') && d.endedAt ? (
                    <span className="manifest__pending">Ended {ENDED.format(d.endedAt)}</span>
                  ) : (
                    <span className="manifest__pending">
                      {running ? '24 hours, once live' : 'Not shipped'}
                    </span>
                  )
                }
              >
                <Actions
                  deployment={d}
                  canScuttle={!!token}
                  onScuttle={() => setConfirming(true)}
                  onRetryZip={onRetryZip}
                />
              </ManifestLabel>
            ) : (
              <div className="shipment__placeholder" aria-busy="true">
                Loading shipment {id.toUpperCase()}
              </div>
            )}
          </div>
          <BuildLog deployment={d} waiting={d?.waiting} lines={lines} clockOffset={clockOffset} />
        </div>
      </main>
      {token && (
        <ConfirmScuttle
          open={confirming}
          onCancel={() => setConfirming(false)}
          onConfirm={async () => {
            update(await scuttle(id, token));
            setConfirming(false);
          }}
        />
      )}
    </>
  );
}

function Actions({
  deployment: d,
  canScuttle,
  onScuttle,
  onRetryZip,
}: {
  deployment: PublicDeployment & { waiting?: 'memory' };
  canScuttle: boolean;
  onScuttle: () => void;
  onRetryZip: (name: string) => void;
}) {
  switch (d.status) {
    case 'queued':
      return (
        <p className="manifest__note">
          {d.waiting === 'memory'
            ? 'Waiting for memory. The build starts when the server has room.'
            : d.queuePosition
              ? `Starts in about ${(d.queuePosition * QUEUE_WAIT_PER_POSITION_MS) / 60_000} minutes.`
              : 'Starting.'}
        </p>
      );
    case 'live':
      return (
        <div className="manifest__actions">
          <CopyUrl url={d.url} />
          <div className="manifest__buttons">
            <a className="manifest__visit" href={d.url} target="_blank" rel="noopener">
              Visit site
            </a>
            {canScuttle && (
              <button className="manifest__scuttle" type="button" onClick={onScuttle}>
                Scuttle
              </button>
            )}
          </div>
          <p className="manifest__note">
            Sites run in a sandbox. If yours shows a blank page, it may need cookies or local storage.
          </p>
        </div>
      );
    case 'failed':
      return (
        <div className="manifest__actions">
          <p className="manifest__reason">{d.error?.message ?? 'The build failed.'}</p>
          {d.sourceType === 'zip' && (
            <div className="manifest__buttons">
              <button
                className="manifest__visit"
                type="button"
                // The label is <project>-<id>; the zip itself was deleted and must be picked again.
                onClick={() => onRetryZip(d.label.slice(0, -(d.id.length + 1)))}
              >
                Try again
              </button>
            </div>
          )}
        </div>
      );
    case 'departed':
      return (
        <div className="manifest__actions">
          <p className="manifest__reason">This shipment has departed. Sites on Ship live for 24 hours.</p>
          <div className="manifest__buttons">
            <a className="manifest__visit" href="/" onClick={goHome}>
              New shipment
            </a>
          </div>
        </div>
      );
    case 'scuttled':
      return (
        <div className="manifest__actions">
          <p className="manifest__reason">Scuttled. The site and its files are gone.</p>
          <div className="manifest__buttons">
            <a className="manifest__visit" href="/" onClick={goHome}>
              New shipment
            </a>
          </div>
        </div>
      );
    default:
      return null;
  }
}

function CopyUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="manifest__url">
      <span className="manifest__url-text">{url.replace(/^https?:\/\//, '')}</span>
      <button
        className="manifest__copy"
        type="button"
        onClick={() =>
          navigator.clipboard.writeText(url).then(
            () => setCopied('yes'),
            () => setCopied('failed'),
          )
        }
      >
        {copied === 'yes' ? 'Copied' : 'Copy URL'}
      </button>
      <span className="visually-hidden" aria-live="polite">
        {copied === 'yes' ? 'Address copied' : copied === 'failed' ? "Couldn't copy; select the address instead" : ''}
      </span>
    </div>
  );
}

export function Missing() {
  useEffect(() => {
    document.title = 'Not found · Ship';
  }, []);
  return (
    <>
      <Header compact />
      <main id="main" tabIndex={-1} className="shipment shipment--missing">
        <div className="missing">
          <h1 className="missing__title">Nothing shipped here.</h1>
          <p>There's no shipment with that id. Old shipments are cleared 7 days after they depart.</p>
          <a className="manifest__visit" href="/" onClick={goHome}>
            New shipment
          </a>
        </div>
      </main>
    </>
  );
}
