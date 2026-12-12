// My deployments (SPEC 8.4, Q7): frame E's console look, slim header, a grid of tickets, no sidebar.
import { useCallback, useEffect, useState } from 'react';
import type { MeResponse, PublicDeployment } from '@ship/shared';
import { getMe, scuttle } from '../api';
import { ConfirmScuttle } from '../components/ConfirmScuttle';
import { goHome, Header } from '../components/Header';
import { Ticket } from '../components/Ticket';
import { getToken } from '../tokens';
import { CARGO } from './Deployment';
import './Mine.css';

const IN_PROGRESS = new Set(['queued', 'fetching', 'installing', 'building', 'publishing']);
const REFRESH_MS = 10_000;

const cargoOf = (d: PublicDeployment) =>
  d.framework ? CARGO[d.framework] : IN_PROGRESS.has(d.status) ? 'Detecting' : 'Unknown';

export function Mine() {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [scuttling, setScuttling] = useState<PublicDeployment | null>(null);

  const load = useCallback(
    () =>
      getMe().then(
        (next) => {
          setMe(next);
          setClockOffset(next.serverNow - Date.now());
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [],
  );

  useEffect(() => {
    document.title = 'My deployments · Ship';
    void load();
  }, [load]);

  // Builds in progress change status; reread while any runs. The minute tick drives FINAL HOUR.
  const running = !!me?.deployments.some((d) => IN_PROGRESS.has(d.status));
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, load]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const live = me?.deployments.filter((d) => d.endedAt === null) ?? [];
  const ended = me?.deployments.filter((d) => d.endedAt !== null) ?? [];
  const token = scuttling ? getToken(scuttling.id) : null;

  const tickets = (list: PublicDeployment[]) => (
    <ul className="mine__grid">
      {list.map((d) => {
        const own = d.endedAt === null && getToken(d.id) !== null;
        return (
          <li key={d.id}>
            <Ticket
              deployment={d}
              cargo={cargoOf(d)}
              clockOffset={clockOffset}
              now={now}
              onScuttle={own ? () => setScuttling(d) : undefined}
            />
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <Header compact current="mine" />
      <main id="main" tabIndex={-1} className="mine">
        <div className="mine__inner">
          <div className="mine__head">
            <h1 className="mine__title">My deployments</h1>
            {me && (
              <p className="mine__limits">
                {me.identity.type === 'github' ? `@${me.identity.login} · ` : ''}
                {me.liveCount} of {me.liveLimit} live · {me.attemptsLeft} {me.attemptsLeft === 1 ? 'build' : 'builds'} left today
              </p>
            )}
          </div>

          {failed && !me ? (
            <p className="mine__empty" role="alert">
              Ship can't be reached right now. Check your connection and try again.
            </p>
          ) : !me ? (
            <p className="mine__empty" aria-busy="true">
              Loading your shipments
            </p>
          ) : me.deployments.length === 0 ? (
            <div className="mine__empty">
              <p>Nothing shipped from this network or account in the last 7 days.</p>
              <a className="manifest__visit" href="/" onClick={goHome}>
                New shipment
              </a>
            </div>
          ) : (
            <>
              {live.length > 0 && (
                <section aria-labelledby="mine-live">
                  <h2 className="mine__section caps" id="mine-live">
                    Live and in the yard
                  </h2>
                  {tickets(live)}
                </section>
              )}
              {ended.length > 0 && (
                <section aria-labelledby="mine-ended">
                  <h2 className="mine__section caps" id="mine-ended">
                    Ended · kept for 7 days
                  </h2>
                  {tickets(ended)}
                </section>
              )}
            </>
          )}
        </div>
      </main>
      {scuttling && token && (
        <ConfirmScuttle
          open
          onCancel={() => setScuttling(null)}
          onConfirm={async () => {
            await scuttle(scuttling.id, token);
            setScuttling(null);
            await load();
          }}
        />
      )}
    </>
  );
}
