import { isAbsolute, relative, resolve, sep } from 'node:path';

/** True when `target`, resolved against `base`, is `base` itself or inside it. */
export function insideBase(base: string, target: string): boolean {
  const rel = relative(resolve(base), resolve(base, target));
  return (
    !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
  );
}
