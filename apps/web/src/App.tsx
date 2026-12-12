import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { PublicDeployment } from '@ship/shared';
import { deployRepo, uploadZip } from './api';
import type { GitHubSubmit } from './components/GitHubPicker';
import type { RepoSubmit } from './components/RepoForm';
import type { ZipSubmit } from './components/ZipForm';
import { Deployment, Missing } from './pages/Deployment';
import { Landing } from './pages/Landing';
import { Mine } from './pages/Mine';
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

  function shipped(created: { id: string; manageToken: string }) {
    saveToken(created.id, created.manageToken);
    setRetryZipName(undefined);
    transition(() => navigate(`/d/${created.id}`));
  }

  async function shipRepo({ url, branch, root }: RepoSubmit) {
    shipped(await deployRepo({ type: 'repo', url, branch: branch.trim() || undefined, root: root.trim() || undefined }));
  }

  async function shipGitHub({ repo, branch, root }: GitHubSubmit) {
    shipped(await deployRepo({ type: 'github', repo, branch: branch.trim() || undefined, root: root.trim() || undefined }));
  }

  async function shipZip({ name, file }: ZipSubmit) {
    shipped(await uploadZip(name, file));
  }

  /** Try again on a failed repo build: the same source again, as a new deployment (CUJ 3). */
  async function retryRepo(d: PublicDeployment) {
    // The demo stores no branch; sending none keeps it the demo (front of the queue, no lookup).
    const branch = d.branch ?? undefined;
    const root = d.root === '/' ? undefined : d.root;
    shipped(
      await deployRepo(
        d.sourceType === 'github'
          ? { type: 'github', repo: d.origin.split('/')[1]!, branch, root }
          : { type: 'repo', url: `github.com/${d.origin}`, branch, root },
      ),
    );
  }

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {route.name === 'landing' ? (
        <Landing onShipRepo={shipRepo} onShipGitHub={shipGitHub} onShipZip={shipZip} retryZipName={retryZipName} key={retryZipName ?? ''} />
      ) : route.name === 'deployment' ? (
        <Deployment
          key={route.id}
          id={route.id}
          onRetryZip={(name) => {
            setRetryZipName(name);
            navigate('/');
          }}
          onRetryRepo={retryRepo}
        />
      ) : route.name === 'mine' ? (
        <Mine />
      ) : (
        <Missing />
      )}
    </>
  );
}
