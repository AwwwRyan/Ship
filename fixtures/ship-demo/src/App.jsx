import { useEffect, useState } from 'react';

const SHIP = 'https://ship.aryansrivastava.dev';
const AUTHOR = 'https://aryansrivastava.dev';
const SOURCE = 'https://github.com/AwwwRyan/ship-demo';

// Ship adds <script data-ship="<id>" data-expires="<ms>"> to every page it serves.
// Run locally, there is no tag, and the label says so instead of inventing a time.
const badge = document.querySelector('script[data-ship][data-expires]');
const shipment = badge && {
  id: badge.dataset.ship,
  expiresAt: Number(badge.dataset.expires),
};

const pad = (n) => String(n).padStart(2, '0');
function hms(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

function useNow(enabled) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [enabled]);
  return now;
}

// One stripe per character of the id, so every shipment's barcode differs.
function barcode(id) {
  let x = 0;
  const stops = [];
  for (const ch of `${id}ship`) {
    const bar = 2 + (ch.charCodeAt(0) % 4);
    const gap = 2 + ((ch.charCodeAt(0) >> 2) % 3);
    stops.push(`var(--ink) ${x}px ${x + bar}px`, `transparent ${x + bar}px ${x + bar + gap}px`);
    x += bar + gap;
  }
  return { backgroundImage: `linear-gradient(90deg, ${stops.join(', ')})`, backgroundSize: `${x}px 100%` };
}

export function App() {
  const now = useNow(Boolean(shipment));
  const left = shipment ? shipment.expiresAt - now : null;
  const id = shipment?.id ?? 'local';

  return (
    <div className="page">
      <header className="top">
        <a className="wordmark" href={SHIP}>
          SHIP
        </a>
        <span className="top__domain">{location.hostname}</span>
      </header>

      <main className="main">
        <section className="intro" aria-labelledby="title">
          <p className="caps intro__tag">Demo shipment · Vite + React</p>
          <h1 id="title" className="intro__title">
            <span>Shipped by Ship.</span> <span className="intro__band">Gone by tomorrow.</span>
          </h1>
          <p className="intro__lede">
            This page is the <a href={SOURCE}>AwwwRyan/ship-demo</a> repo. Ship downloaded it,
            installed it with <code>npm ci</code> in a sealed container, built it with the network
            switched off, and put it live on this subdomain. In 24 hours it departs, and the
            subdomain goes with it.
          </p>
          <div className="actions">
            <a className="button" href={SHIP}>
              Ship your own site
            </a>
            <a className="link" href={AUTHOR}>
              Who built Ship
            </a>
          </div>
        </section>

        <article className="label" aria-label="Shipping manifest">
          <div className="label__strip">
            <span className="caps">Shipping manifest</span>
            <span className="caps">#{id}</span>
          </div>
          <dl className="label__fields">
            <div className="field field--wide">
              <dt className="caps">Destination</dt>
              <dd className="field__dest">{location.hostname}</dd>
            </div>
            <div className="field">
              <dt className="caps">Origin</dt>
              <dd>AwwwRyan/ship-demo</dd>
            </div>
            <div className="field">
              <dt className="caps">Cargo</dt>
              <dd>Vite + React</dd>
            </div>
            <div className="field field--wide field--departs">
              <div>
                <dt className="caps">Departs in</dt>
                <dd className="field__clock">
                  {left === null ? 'Not shipped' : left > 0 ? <time>{hms(left)}</time> : 'Departing'}
                </dd>
              </div>
              <span className="stamp">
                {shipment ? 'LIVE' : 'LOCAL'}
              </span>
            </div>
          </dl>
          <div className="label__code" aria-hidden="true">
            <div className="barcode" style={barcode(id)} />
            <span>{id}</span>
          </div>
        </article>
      </main>

      <footer className="foot">
        <p>
          No cookies, no local storage: Ship serves every site in a browser sandbox.{' '}
          <a href={SOURCE}>Source on GitHub</a>
        </p>
      </footer>
    </div>
  );
}
