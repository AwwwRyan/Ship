// A GitHub-style tarball in memory: every entry under `owner-repo-sha/`.
import { create, WriteEntry } from 'tar';

export type TarEntry =
  | { path: string; data?: string | Uint8Array }
  | { path: string; type: 'Directory' }
  | { path: string; type: 'SymbolicLink' | 'Link'; linkpath: string };

export const TAR_PREFIX = 'AwwwRyan-ship-demo-1a2b3c4/';

export function makeTarball(entries: TarEntry[], { gzip = true, prefix = TAR_PREFIX } = {}): ReadableStream<Uint8Array> {
  return create(
    { gzip },
    entries.map((e) =>
      'type' in e
        ? new WriteEntry({ ...e, path: prefix + e.path, mode: e.type === 'Directory' ? 0o755 : 0o644 })
        : new WriteEntry({ path: prefix + e.path, mode: 0o644 }, e.data ?? ''),
    ),
  );
}
