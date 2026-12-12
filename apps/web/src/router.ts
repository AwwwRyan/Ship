// No router library (D8): four routes over location.pathname and the History API.
import { useSyncExternalStore } from 'react';

export type Route = { name: 'landing' } | { name: 'mine' } | { name: 'deployment'; id: string } | { name: 'not-found' };

export function matchRoute(pathname: string): Route {
  if (pathname === '/') return { name: 'landing' };
  if (pathname === '/mine' || pathname === '/mine/') return { name: 'mine' };
  const d = /^\/d\/([a-z0-9]{4})\/?$/.exec(pathname);
  return d ? { name: 'deployment', id: d[1]! } : { name: 'not-found' };
}

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener('popstate', fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('popstate', fn);
  };
};

export function navigate(path: string) {
  history.pushState(null, '', path);
  listeners.forEach((fn) => fn());
  window.scrollTo(0, 0);
}

export function usePathname() {
  return useSyncExternalStore(subscribe, () => location.pathname);
}
