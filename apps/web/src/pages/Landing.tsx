import { useEffect, useState, type ReactNode } from 'react';
import {
  BUILD_ATTEMPTS_PER_PERSON,
  BUILD_PIDS_LIMIT,
  BUILD_TIMEOUT_MS,
  DEMO_EXTRA_SLOTS,
  GLOBAL_LIVE_CAP,
  LIVE_SITES_PER_PERSON,
  OUTPUT_MAX_FILES,
  SITE_LIFETIME_MS,
  QUEUE_WAITING_MAX,
  SOURCE_MAX_FILES,
  message,
  type StatusResponse,
} from '@ship/shared';
import { ApiRefusal, getStatus } from '../api';
import { Countdown } from '../components/Countdown';
import { GitHubPicker, type GitHubSubmit } from '../components/GitHubPicker';
import { Header, SHIP_REPO_URL } from '../components/Header';
import { ManifestLabel } from '../components/ManifestLabel';
import { Notice } from '../components/Notice';
import { RepoForm, type RepoSubmit } from '../components/RepoForm';
import {
  panelId,
  SourceTabs,
  tabId,
  type Source,
} from '../components/SourceTabs';
import { ZipForm, type ZipSubmit } from '../components/ZipForm';
import './Landing.css';

const HOURS = SITE_LIFETIME_MS / 3_600_000;
// The example label counts down from 23:59:59; a frozen clock under reduced motion.
const EXAMPLE_MS = SITE_LIFETIME_MS - 1000;
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Section 5 limits in plain words; numbers come from @ship/shared.
const LIMITS: [string, string][] = [
  ['Live sites per person', `${LIVE_SITES_PER_PERSON}`],
  ['Builds per person', `${BUILD_ATTEMPTS_PER_PERSON} a day, one at a time`],
  ['Live sites in total', `${GLOBAL_LIVE_CAP}`],
  ['Site lifetime', `${HOURS} hours from going live`],
  ['Build time', `${BUILD_TIMEOUT_MS / 60_000} minutes, fetch to finish`],
  ['Build container', `512 MB · 1 CPU · ${BUILD_PIDS_LIMIT} processes`],
  ['Zip upload', '10 MB, 50 MB unpacked'],
  ['Source', `${SOURCE_MAX_FILES} files · repos up to 100 MB`],
  ['Built site', `20 MB · ${OUTPUT_MAX_FILES} files`],
  ['Projects', 'Plain HTML, Vite or Create React App'],
];

// Log lines from frame A: step, the demo's command, ok (none on the last), plain words.
const STEPS: [string, ReactNode, boolean, string][] = [
  [
    'fetch',
    'AwwwRyan/ship-demo@main',
    true,
    'Repo or zip, downloaded and unpacked. Links, paths that leave the folder and node_modules are refused.',
  ],
  [
    'install',
    'npm ci --ignore-scripts',
    true,
    'Runs in a throwaway container: 512 MB, 1 CPU, no install scripts.',
  ],
  [
    'build',
    // No-break space keeps "(network: none)" together on narrow screens.
    'npm run build (network: none)',
    true,
    'A second container with the network switched off.',
  ],
  [
    'live',
    // <wbr> so narrow screens break before the domain, not mid-name.
    <>
      ship-demo-x7k2
      <wbr />
      .ship.aryansrivastava.dev
    </>,
    false,
    `Served on its own subdomain for ${HOURS} hours, then deleted.`,
  ],
];

function useStatus() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  useEffect(() => {
    let cancelled = false;
    getStatus().then(
      (next) => !cancelled && setStatus(next),
      () => {}, // No count or notice is better than a wrong one.
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return status;
}

/**
 * Said before anyone presses Ship it: paused, full or busy, in the refusal's own words. The repo
 * tab holds the demo, which gets extra slots and skips the queue cap, so it's judged by those;
 * another URL there hears the refusal on submit.
 */
function stateNotice(status: StatusResponse | null, source: Source): ApiRefusal | null {
  if (!status) return null;
  const demo = source === 'repo';
  if (status.paused) return new ApiRefusal('PAUSED', message('PAUSED'));
  if (status.liveCount >= status.liveCap + (demo ? DEMO_EXTRA_SLOTS : 0))
    return new ApiRefusal('GLOBAL_CAP', message('GLOBAL_CAP'));
  if (!demo && status.queueLength >= QUEUE_WAITING_MAX) return new ApiRefusal('QUEUE_FULL', message('QUEUE_FULL'));
  return null;
}

export function Landing({
  onShipRepo,
  onShipGitHub,
  onShipZip,
  retryZipName,
}: {
  onShipRepo: (value: RepoSubmit) => Promise<void>;
  onShipGitHub: (value: GitHubSubmit) => Promise<void>;
  onShipZip: (value: ZipSubmit) => Promise<void>;
  /** Set by Try again on a failed zip build: opens the Upload tab with the name filled in. */
  retryZipName?: string;
}) {
  // Back from GitHub's sign-in page (`/?github=connected|failed`): open the GitHub tab.
  const [githubReturn] = useState(() => new URLSearchParams(location.search).get('github'));
  const [source, setSource] = useState<Source>(
    retryZipName !== undefined ? 'zip' : githubReturn ? 'github' : 'repo',
  );
  useEffect(() => {
    if (githubReturn) history.replaceState(null, '', '/');
  }, [githubReturn]);
  const status = useStatus();
  const shipped = status?.totalShipped ?? null;
  const notice = stateNotice(status, source);
  // +999 so the first second reads 23:59:59, not 23:59:58.
  const [exampleExpires] = useState(() => Date.now() + EXAMPLE_MS + 999);

  return (
    <>
      <Header />
      <main id="main" tabIndex={-1}>
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero__copy">
            <p className="hero__tag caps">
              <span className="hero__chip">Static · Vite · React</span>
              <span>Every deploy departs after {HOURS} hours</span>
            </p>
            <h1 className="hero__title" id="hero-title">
              <span>Load it.</span> <span>Ship it.</span>{' '}
              <span className="hero__title-signal">Gone by tomorrow.</span>
            </h1>
            <p className="hero__lede">
              Point Ship at a GitHub repo or drop in a zip. It builds your site
              in a sealed container and puts it live on its own subdomain.
            </p>

            <div className="hero__form">
              {notice && <Notice error={notice} />}
              <SourceTabs value={source} onChange={setSource} />
              {/* All panels share one grid cell, so switching tabs never moves the page. */}
              <div className="hero__panels">
              <div
                id={panelId('github')}
                role="tabpanel"
                aria-labelledby={tabId('github')}
                hidden={source !== 'github'}
              >
                <GitHubPicker
                  active={source === 'github'}
                  onSubmit={onShipGitHub}
                  connectFailed={githubReturn === 'failed'}
                />
              </div>
              <div
                id={panelId('repo')}
                role="tabpanel"
                aria-labelledby={tabId('repo')}
                hidden={source !== 'repo'}
              >
                <RepoForm onSubmit={onShipRepo} />
              </div>
              <div
                id={panelId('zip')}
                role="tabpanel"
                aria-labelledby={tabId('zip')}
                hidden={source !== 'zip'}
              >
                <ZipForm onSubmit={onShipZip} initialName={retryZipName} />
              </div>
              </div>
            </div>
          </div>

          <div className="hero__label">
            <ManifestLabel
              example
              id="x7k2"
              label="ship-demo-x7k2"
              sitesDomain="ship.aryansrivastava.dev"
              origin="AwwwRyan/ship-demo"
              branch="main"
              cargo="Vite + React"
              build="Sealed · no network"
              status="live"
              departs={
                REDUCED_MOTION ? (
                  <Countdown frozenMs={EXAMPLE_MS} />
                ) : (
                  <Countdown expiresAt={exampleExpires} />
                )
              }
            />
          </div>
        </section>

        <section className="how" id="how-it-works" aria-labelledby="how-title">
          <div className="how__inner">
            <h2 id="how-title">How it works</h2>
            <ol className="how__steps">
              {STEPS.map(([step, command, ok, text], i) => (
                <li key={step} className="how__step">
                  <span className="how__num">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="how__name">{step}</span>
                  <span className="how__line">
                    <code className="how__command">{command}</code>
                    {ok && <span className="how__ok">ok</span>}
                  </span>
                  <p className="how__text">{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="limits" id="limits" aria-labelledby="limits-title">
          <div className="limits__inner">
            <div className="limits__intro">
              <h2 id="limits-title">Limits</h2>
              <p>
                Ship runs on one small server, so it keeps things small. Every
                refusal says which limit you hit.
              </p>
              <p className="limits__sandbox">
                Sites run in a browser sandbox: no cookies, local storage or
                form submissions.
              </p>
            </div>
            <dl className="limits__list">
              {LIMITS.map(([name, value]) => (
                <div key={name} className="limits__item">
                  <dt className="caps">{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="footer__inner">
          {shipped !== null && shipped >= 1 && (
            <p className="footer__count">
              <span className="footer__number">
                {shipped.toLocaleString('en')}
              </span>{' '}
              {shipped === 1 ? 'site' : 'sites'} shipped
            </p>
          )}
          <p className="footer__links caps">
            <a href={SHIP_REPO_URL}>Source on GitHub</a>
            <a href="https://aryansrivastava.dev">Made by Aryan Srivastava</a>
          </p>
        </div>
      </footer>
    </>
  );
}
