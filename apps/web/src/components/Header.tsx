import './Header.css';

export const SHIP_REPO_URL = 'https://github.com/AwwwRyan/Ship';

/** Wordmark, domain and links. `compact` is the slim bar of the build view (M5). */
export function Header({ compact = false }: { compact?: boolean }) {
  return (
    <header className={compact ? 'header header--compact' : 'header'}>
      <div className="header__inner">
        <a className="header__brand" href="/" aria-label="Ship, home">
          <span className="header__wordmark" aria-hidden="true">
            SHIP
          </span>
          <span className="header__domain">ship.aryansrivastava.dev</span>
        </a>
        <nav className="header__nav" aria-label="Main">
          <a href="#how-it-works">How it works</a>
          <a href="#limits">Limits</a>
          <a href={SHIP_REPO_URL}>GitHub</a>
        </nav>
      </div>
    </header>
  );
}
