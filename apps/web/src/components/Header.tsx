import type { MouseEvent } from 'react';
import { navigate } from '../router';
import './Header.css';

export const SHIP_REPO_URL = 'https://github.com/AwwwRyan/Ship';

/** In-app link: no reload, unless the reader asked for a new tab. */
export function goHome(event: MouseEvent) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  navigate('/');
}

/** Wordmark, domain and links. `compact` is the slim bar of the build view (SPEC 8.2). */
export function Header({ compact = false }: { compact?: boolean }) {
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
            <a href="/" onClick={goHome}>
              New shipment
            </a>
          ) : (
            <>
              <a href="#how-it-works">How it works</a>
              <a href="#limits">Limits</a>
              <a href={SHIP_REPO_URL}>GitHub</a>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
