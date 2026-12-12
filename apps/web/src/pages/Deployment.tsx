import { useEffect, useState } from 'react';
import { FINAL_HOUR_MS, QUEUE_WAIT_PER_POSITION_MS, type Framework, type PublicDeployment } from '@ship/shared';
import { ApiRefusal, redeploy, scuttle } from '../api';
import { BuildLog } from '../components/BuildLog';
import { ConfirmScuttle } from '../components/ConfirmScuttle';
import { Countdown } from '../components/Countdown';
import { goHome, Header } from '../components/Header';
import { ManifestLabel } from '../components/ManifestLabel';
import { Notice } from '../components/Notice';
import { useDeployment } from '../hooks/useDeployment';
import { getToken } from '../tokens';
import './Deployment.css';

export const CARGO: Record<Framework, string> = {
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

export function Deployment({
  id,
  onRetryZip,
  onRetryRepo,
}: {
  id: string;
  onRetryZip: (name: string) => void;
  /** Ships the same repo, branch and root folder again as a new deployment (CUJ 3). */
  onRetryRepo: (deployment: PublicDeployment) => Promise<void>;
}) {
  const { deployment: d, lines, clockOffset, notFound, update, reconnect } = useDeployment(id);
  const now = useNow(30_000);
  const [confirming, setConfirming] = useState(false);
  const token = getToken(id);

  useEffect(() => {
    document.title = d ? `${d.label} · Ship` : 'Shipment · Ship';
  }, [d]);

  if (notFound) return <Missing />;

  const running = !!d && IN_PROGRESS.has(d.status);
  // Live and served: also while a redeploy builds, since the old version stays up (section 4.1).
  const serving = !!d && d.liveAt !== null && d.endedAt === null;
  const finalHour = serving && !!d.expiresAt && d.expiresAt - (now + clockOffset) < FINAL_HOUR_MS;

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
                  serving && d.expiresAt ? (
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
                  token={token}
                  onScuttle={() => setConfirming(true)}
                  onRedeployed={(next) => {
                    update(next);
                    reconnect();
                  }}
                  onRetryZip={onRetryZip}
                  onRetryRepo={onRetryRepo}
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
  token,
  onScuttle,
  onRedeployed,
  onRetryZip,
  onRetryRepo,
}: {
  deployment: PublicDeployment & { waiting?: 'memory' };
  /** This browser's manage token: Scuttle and Redeploy only show with it (SPEC 10). */
  token: string | null;
  onScuttle: () => void;
  onRedeployed: (deployment: PublicDeployment) => void;
  onRetryZip: (name: string) => void;
  onRetryRepo: (deployment: PublicDeployment) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<ApiRefusal | null>(null);
  /** Runs an action once at a time; a refusal shows under the buttons in its SPEC wording. */
  const act = (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    action()
      .catch((err: unknown) => setRefusal(err instanceof ApiRefusal ? err : new ApiRefusal('NETWORK', String(err))))
      .finally(() => setBusy(false));
  };
  const notice = refusal && <Notice error={refusal} />;
  // A redeploy builds while the old version keeps serving (section 4.1).
  const serving = d.liveAt !== null && d.endedAt === null;
  const canRedeploy = !!token && d.sourceType !== 'zip';

  const liveActions = (
    <>
      <CopyUrl url={d.url} />
      <div className="manifest__buttons">
        <a className="manifest__visit" href={d.url} target="_blank" rel="noopener">
          Visit site
        </a>
        {d.status === 'live' && canRedeploy && (
          <button
            className="manifest__scuttle"
            type="button"
            aria-disabled={busy || undefined}
            onClick={() => act(async () => onRedeployed(await redeploy(d.id, token!)))}
          >
            {busy ? 'Redeploying' : 'Redeploy'}
          </button>
        )}
        {token && (
          <button className="manifest__scuttle" type="button" onClick={onScuttle}>
            Scuttle
          </button>
        )}
      </div>
    </>
  );

  if (serving && d.status !== 'live')
    return (
      <div className="manifest__actions">
        <p className="manifest__note">
          {d.status === 'queued' && d.queuePosition
            ? `Redeploy starts in about ${(d.queuePosition * QUEUE_WAIT_PER_POSITION_MS) / 60_000} minutes. `
            : 'Redeploying. '}
          The current version stays live until the new one is ready.
        </p>
        {liveActions}
      </div>
    );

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
          {d.error && (
            <p className="manifest__reason">
              Last redeploy failed{d.error.step ? ` at ${d.error.step}` : ''}. {d.error.message} This version is still live.
            </p>
          )}
          {liveActions}
          {notice}
          <p className="manifest__note">
            Sites run in a sandbox. If yours shows a blank page, it may need cookies or local storage.
          </p>
        </div>
      );
    case 'failed':
      return (
        <div className="manifest__actions">
          <p className="manifest__reason">{d.error?.message ?? 'The build failed.'}</p>
          <div className="manifest__buttons">
            <button
              className="manifest__visit"
              type="button"
              aria-disabled={busy || undefined}
              onClick={() =>
                d.sourceType === 'zip'
                  ? // The label is <project>-<id>; the zip itself was deleted and must be picked again.
                    onRetryZip(d.label.slice(0, -(d.id.length + 1)))
                  : // The same repo, branch and root folder, shipped again as a new deployment (CUJ 3).
                    act(() => onRetryRepo(d))
              }
            >
              {busy ? 'Shipping' : 'Try again'}
            </button>
          </div>
          {notice}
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
