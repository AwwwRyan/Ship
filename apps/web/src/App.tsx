import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { uploadZip } from './api';
import type { ZipSubmit } from './components/ZipForm';
import { Deployment, Missing } from './pages/Deployment';
import { Landing } from './pages/Landing';
import { matchRoute, navigate, usePathname } from './router';
import { saveToken } from './tokens';

const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)');

/** Swaps the page inside a view transition where the browser has one and motion is welcome. */
function transition(update: () => void) {
  if (!document.startViewTransition || REDUCED_MOTION.matches) return update();
  document.startViewTransition(() => flushSync(update));
}

export function App() {
  const route = matchRoute(usePathname());
  const [retryZipName, setRetryZipName] = useState<string>();

  // Screen readers land on the new page's content after an in-app navigation, not the old focus.
  const key = route.name === 'deployment' ? route.id : route.name;
  const shownKey = useRef(key);
  useEffect(() => {
    if (shownKey.current === key) return; // first load (StrictMode runs this twice)
    shownKey.current = key;
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [key]);

  useEffect(() => {
    if (route.name === 'landing') document.title = 'Ship · Deploy a static site for 24 hours';
  }, [route.name]);

  async function shipZip({ name, file }: ZipSubmit) {
    const created = await uploadZip(name, file);
    saveToken(created.id, created.manageToken);
    setRetryZipName(undefined);
    transition(() => navigate(`/d/${created.id}`));
  }

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {route.name === 'landing' ? (
        <Landing onShipZip={shipZip} retryZipName={retryZipName} key={retryZipName ?? ''} />
      ) : route.name === 'deployment' ? (
        <Deployment
          key={route.id}
          id={route.id}
          onRetryZip={(name) => {
            setRetryZipName(name);
            navigate('/');
          }}
        />
      ) : (
        <Missing />
      )}
    </>
  );
}
