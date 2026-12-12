import { useEffect, useState, type MouseEvent } from 'react';
import { getMe } from '../api';
import { navigate } from '../router';
import './Header.css';

export const SHIP_REPO_URL = 'https://github.com/AwwwRyan/Ship';

/** In-app link to `path`: no reload, unless the reader asked for a new tab. */
export function goTo(path: string) {
  return (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    navigate(path);
  };
}
export const goHome = goTo('/');

/** Whether this person has any deployment to list (SPEC 8.4); false until /api/me answers. */
// Once yes, yes for the session: deployments stay listed for 7 days. Every header mounts again on
// navigation and every reload, so this saves an /api/me call per page (sessionStorage can throw).
const YES_KEY = 'ship:has-deployments';
let knownYes = (() => {
  try {
    return sessionStorage.getItem(YES_KEY) === '1';
  } catch {
    return false;
  }
})();

function useHasDeployments() {
  const [has, setHas] = useState(knownYes);
  useEffect(() => {
    if (knownYes) return;
    let cancelled = false;
    getMe().then(
      (me) => {
        knownYes = me.deployments.length > 0;
        try {
          if (knownYes) sessionStorage.setItem(YES_KEY, '1');
        } catch {
          // the link just asks again on the next load
        }
        if (!cancelled) setHas(knownYes);
      },
      () => {}, // no link is better than a broken one
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return has;
}

/** Wordmark, domain and links. `compact` is the slim bar of the build view (SPEC 8.2). */
export function Header({ compact = false, current }: { compact?: boolean; current?: 'mine' }) {
  const hasDeployments = useHasDeployments();
  const mine = (hasDeployments || current === 'mine') && (
    <a href="/mine" onClick={goTo('/mine')} aria-current={current === 'mine' ? 'page' : undefined}>
      My deployments
    </a>
  );
  return (
    <header className={compact ? 'header header--compact' : 'header'}>
      <div className="header__inner">
        <a className="header__brand" href="/" aria-label="Ship, home" onClick={goHome}>
          <span className="header__wordmark" aria-hidden="true">
            SHIP
          </span>
          <span className="header__domain">ship.aryansrivastava.dev</span>
        </a>
        <nav className="header__nav" aria-label="Main">
          {compact ? (
            <>
              {mine}
              <a href="/" onClick={goHome}>
                New shipment
              </a>
            </>
          ) : (
            <>
              <a href="#how-it-works">How it works</a>
              <a href="#limits">Limits</a>
              {/* Phones: the footer's "Source on GitHub" stands in, so the rest fit on one row. */}
              <a className="header__wide" href={SHIP_REPO_URL}>
                GitHub
              </a>
              {mine}
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
