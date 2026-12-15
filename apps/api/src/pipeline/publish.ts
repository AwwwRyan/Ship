// Validate output, inject the badge, publish atomically (design doc section 4, steps 5-7).
import { chmod, copyFile, lstat, mkdir, opendir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import {
  ALLOWED_OUTPUT_EXTENSIONS,
  OUTPUT_MAX_BYTES,
  OUTPUT_MAX_FILES,
} from '@ship/shared';
import { ApiError } from '../errors.js';

/** Every entry the walk visits; files alone stop at OUTPUT_MAX_FILES. */
export const OUTPUT_MAX_ENTRIES = OUTPUT_MAX_FILES * 5;

export interface OutputFile {
  /** Relative path with `/` separators */
  rel: string;
  size: number;
}

/**
 * Walks `dir` with lstat (links are never followed). Built output fails on any file outside
 * the SPEC 13 allowlist; static sites skip those and every dotfile, with one log line (Q3).
 */
export async function validateOutput(
  dir: string,
  kind: 'static' | 'built',
  log: (line: string) => void,
): Promise<OutputFile[]> {
  const files: OutputFile[] = [];
  const skipped: string[] = [];
  let bytes = 0;
  let entries = 0;

  async function walk(rel: string) {
    // opendir streams: a build that writes 200k files is refused after the cap, not read into memory.
    for await (const entry of await opendir(join(dir, rel))) {
      // Folders and skipped files count too, so empty folders can't make the walk endless.
      if (++entries > OUTPUT_MAX_ENTRIES) throw new ApiError('OUTPUT_TOO_MANY');
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      const ext = extname(entry.name).toLowerCase();
      if (kind === 'static' && entry.name.startsWith('.')) {
        skipped.push(entry.isDirectory() ? `${path}/` : path);
        continue;
      }
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      // Symlinks, FIFOs, sockets and devices fail the publish in both cases (SPEC 13).
      if (!entry.isFile()) throw new ApiError('OUTPUT_DISALLOWED', { ext: entry.isSymbolicLink() ? 'symlink' : 'special file' });
      if (!ALLOWED_OUTPUT_EXTENSIONS.includes(ext)) {
        if (kind === 'built') throw new ApiError('OUTPUT_DISALLOWED', { ext: ext || entry.name });
        skipped.push(path);
        continue;
      }
      if (files.length >= OUTPUT_MAX_FILES) throw new ApiError('OUTPUT_TOO_MANY');
      const { size } = await lstat(join(dir, path));
      bytes += size;
      if (bytes > OUTPUT_MAX_BYTES) throw new ApiError('OUTPUT_TOO_LARGE');
      files.push({ rel: path, size });
    }
  }

  // The root itself: a build could leave `dist` as a symlink to a host folder, which readdir would follow.
  const root = await lstat(dir).catch(() => null);
  if (root?.isSymbolicLink()) throw new ApiError('OUTPUT_DISALLOWED', { ext: 'symlink' });
  if (!root?.isDirectory()) throw new ApiError('NO_INDEX');
  await walk('');
  if (skipped.length) log(`Skipped ${skipped.length} file(s) Ship doesn't host: ${skipped.slice(0, 10).join(', ')}${skipped.length > 10 ? ', …' : ''}`);
  if (!files.some((f) => f.rel === 'index.html')) throw new ApiError('NO_INDEX');
  return files;
}

/** Inserts `tag` before the last `</body>` (any case), or appends it. */
export function injectBadge(html: string, tag: string): string {
  // Matched on the original string: toLowerCase() can change its length ("İ"), shifting the index.
  const at = [...html.matchAll(/<\/body>/gi)].at(-1)?.index;
  return at === undefined ? html + tag : html.slice(0, at) + tag + html.slice(at);
}

export function badgeTag(appOrigin: string, id: string, expiresAt: number): string {
  return `<script src="${appOrigin}/badge.js" data-ship="${id}" data-expires="${expiresAt}" defer></script>`;
}

/**
 * Copies `files` from `srcDir` to `<sitesDir>/.incoming-<id>/` with explicit modes, badge in
 * every HTML file; then, if `stillWanted()` (re-reads the row: not scuttled, not expired),
 * renames it to `<sitesDir>/<label>`. Returns false when the build was discarded.
 * `replace` (a redeploy, section 4.1): the live folder moves to `.old-<id>-<ts>` first and is
 * deleted after; if the new folder can't move in, the old one moves back.
 */
export async function publish(opts: {
  srcDir: string;
  files: OutputFile[];
  sitesDir: string;
  id: string;
  label: string;
  badge: string;
  replace?: boolean;
  stillWanted: () => boolean;
}): Promise<boolean> {
  const incoming = join(opts.sitesDir, `.incoming-${opts.id}`);
  await rm(incoming, { recursive: true, force: true });
  try {
    // No chmod on folders: it would clear the setgid inherited from SITES_DIR, and files inside
    // would get the API's group instead of caddy's (Caddy then 404s). mkdir's mode is enough.
    await mkdir(incoming, { mode: 0o750 });
    for (const { rel } of opts.files) {
      const from = join(opts.srcDir, rel);
      const to = join(incoming, rel);
      const parts = rel.split('/');
      for (let i = 1; i < parts.length; i++) {
        const sub = join(incoming, ...parts.slice(0, i));
        await mkdir(sub, { recursive: true, mode: 0o750 });
      }
      if (/\.html?$/i.test(rel)) {
        await writeFile(to, injectBadge(await readFile(from, 'utf8'), opts.badge));
      } else {
        await copyFile(from, to);
      }
      await chmod(to, 0o640);
    }
    if (!opts.stillWanted()) {
      await rm(incoming, { recursive: true, force: true });
      return false;
    }
    const live = join(opts.sitesDir, opts.label);
    if (!opts.replace) {
      await rename(incoming, live);
      return true;
    }
    const old = join(opts.sitesDir, `.old-${opts.id}-${Date.now()}`);
    await rename(live, old);
    try {
      await rename(incoming, live);
    } catch (err) {
      await rename(old, live);
      throw err;
    }
    await rm(old, { recursive: true, force: true });
    return true;
  } catch (err) {
    await rm(incoming, { recursive: true, force: true });
    throw err;
  }
}
