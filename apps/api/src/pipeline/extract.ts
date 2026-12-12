// Zip checks and extraction (design doc sections 1 and 4). Every entry passes the same
// rules before a byte is written; the first breach stops everything.
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as yauzl from 'yauzl';
import { SOURCE_MAX_FILES, ZIP_MAX_UNCOMPRESSED_BYTES, type ErrorCode } from '@ship/shared';
import { ApiError } from '../errors.js';
import { insideBase } from '../paths.js';

const S_IFMT = 0o170000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;
// Finder adds this folder of resource forks to every zip it makes; it is never part of a site.
const MAC_JUNK = '__MACOSX/';

// npm and Yarn config: a project copy could point the registry or a proxy at internal addresses (R6).
const PACKAGE_MANAGER_CONFIG = new Set(['.npmrc', '.yarnrc', '.yarnrc.yml']);
/** True for a file extraction must not write (any folder depth). The M6 tar path uses it too. */
export const isPackageManagerConfig = (rel: string) => PACKAGE_MANAGER_CONFIG.has(basename(rel));

/** The refusal for one entry name and mode, or null when it may be extracted. */
export function entryRule(name: string, mode: number): ErrorCode | null {
  const segments = name.split('/').filter(Boolean);
  if (segments.includes('node_modules')) return 'NODE_MODULES';
  const type = mode & S_IFMT;
  // Links, devices, FIFOs; zips made on Windows store no type at all.
  if (type !== 0 && type !== S_IFREG && type !== S_IFDIR) return 'ZIP_INVALID';
  // eslint-disable-next-line no-control-regex -- control characters in names are what this refuses
  if (name.startsWith('/') || /[\\:\x00-\x1f]/.test(name)) return 'ZIP_INVALID';
  if (segments.some((s) => s === '.' || s === '..')) return 'ZIP_INVALID';
  return null;
}

const isDir = (entry: yauzl.Entry) => entry.fileName.endsWith('/');
const modeOf = (entry: yauzl.Entry) => entry.externalFileAttributes >>> 16;

async function open(file: string) {
  try {
    return await yauzl.openPromise(file, { lazyEntries: true, autoClose: false });
  } catch {
    throw new ApiError('ZIP_INVALID');
  }
}

/** Runs `fn` on every entry outside `__MACOSX/`; any non-ApiError becomes ZIP_INVALID. */
async function eachEntry(
  file: string,
  fn: (entry: yauzl.Entry, zip: yauzl.ZipFile) => Promise<void> | void,
) {
  const zip = await open(file);
  try {
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName.startsWith(MAC_JUNK)) continue;
      const refusal = entryRule(entry.fileName, modeOf(entry));
      if (refusal) throw new ApiError(refusal);
      await fn(entry, zip);
    }
  } catch (err) {
    throw err instanceof ApiError ? err : new ApiError('ZIP_INVALID');
  } finally {
    zip.close();
  }
}

/** Every entry in a zip's central directory, folders included; files alone stop at SOURCE_MAX_FILES. */
export const ZIP_MAX_ENTRIES = SOURCE_MAX_FILES * 4;

/**
 * Reads the central directory only: entry rules, at most 500 files and 50 MB declared.
 * Returns the single top-level folder to strip (SPEC 3.3), or ''.
 */
export async function precheckZip(file: string): Promise<{ prefix: string }> {
  let entries = 0;
  let files = 0;
  let bytes = 0;
  let top: string | null | undefined; // undefined: none seen yet; null: more than one
  await eachEntry(file, (entry) => {
    // Folders count here, so a 10 MB zip of 200k empty folders can't cost 200k mkdirs.
    if (++entries > ZIP_MAX_ENTRIES) throw new ApiError('TOO_MANY_FILES');
    const first = entry.fileName.split('/')[0]!;
    const nested = entry.fileName.includes('/');
    if (!nested) top = null;
    else if (top === undefined) top = first;
    else if (top !== first) top = null;
    if (isDir(entry)) return;
    if (++files > SOURCE_MAX_FILES) throw new ApiError('TOO_MANY_FILES');
    bytes += entry.uncompressedSize;
    if (bytes > ZIP_MAX_UNCOMPRESSED_BYTES) throw new ApiError('ZIP_INVALID');
  });
  return { prefix: top ? `${top}/` : '' };
}

/** Extracts into `dest`, counting files and the bytes actually written; `removed` lists the skipped config files. */
export async function extractZip(file: string, dest: string, prefix: string) {
  let entries = 0;
  let files = 0;
  let bytes = 0;
  const removed: string[] = [];
  await mkdir(dest, { recursive: true });
  await eachEntry(file, async (entry, zip) => {
    if (++entries > ZIP_MAX_ENTRIES) throw new ApiError('TOO_MANY_FILES');
    const rel = entry.fileName.slice(prefix.length);
    if (!entry.fileName.startsWith(prefix) || !rel) return;
    const target = join(dest, rel);
    if (!insideBase(dest, target)) throw new ApiError('ZIP_INVALID');
    if (isDir(entry)) {
      await mkdir(target, { recursive: true });
      return;
    }
    if (isPackageManagerConfig(rel)) {
      removed.push(rel);
      return;
    }
    if (++files > SOURCE_MAX_FILES) throw new ApiError('TOO_MANY_FILES');
    await mkdir(dirname(target), { recursive: true });
    const counter = new Transform({
      transform(chunk: Buffer, _enc, done) {
        bytes += chunk.length;
        done(bytes > ZIP_MAX_UNCOMPRESSED_BYTES ? new ApiError('ZIP_INVALID') : null, chunk);
      },
    });
    // 'wx': a duplicate name never overwrites a file already written.
    await pipeline(await zip.openReadStreamPromise(entry), counter, createWriteStream(target, { flags: 'wx' }));
  });
  return { files, bytes, removed };
}
