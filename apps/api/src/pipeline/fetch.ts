// Repo tarball extraction (design doc section 4, step 1). Same entry rules as zips; only
// the chosen root folder is extracted, so the 500-file and 50 MB limits count it alone (Q3).
import { mkdir } from 'node:fs/promises';
import { extract } from 'tar';
import { REPO_MAX_DOWNLOAD_BYTES, SOURCE_MAX_FILES, ZIP_MAX_UNCOMPRESSED_BYTES, type ErrorCode } from '@ship/shared';
import { ApiError } from '../errors.js';
import { entryRule, isPackageManagerConfig } from './extract.js';

const FILE_TYPES = new Set(['File', 'OldFile', 'ContiguousFile']);

/**
 * Extracts the contents of `root` ('/' or '/site') from a gzipped GitHub tarball into `dest`.
 * Throws the first refusal; a tar warning (strict mode) is UNSAFE_ARCHIVE.
 */
export async function extractTarball(body: ReadableStream<Uint8Array>, dest: string, root: string) {
  const rootParts = root === '/' ? [] : root.slice(1).split('/');
  const rootPrefix = rootParts.map((p) => `${p}/`).join('');
  let files = 0;
  let bytes = 0;
  let rootFound = rootParts.length === 0;
  const removed: string[] = [];
  let refusal: ApiError | undefined;
  const refuse = (code: ErrorCode): never => {
    refusal ??= new ApiError(code);
    throw refusal;
  };

  let downloaded = 0;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      downloaded += chunk.byteLength;
      if (downloaded > REPO_MAX_DOWNLOAD_BYTES) controller.error((refusal ??= new ApiError('REPO_TOO_LARGE')));
      else controller.enqueue(chunk);
    },
  });

  await mkdir(dest, { recursive: true });
  try {
    await extract({
      input: body.pipeThrough(counter),
      cwd: dest,
      // GitHub's `owner-repo-sha/` folder, then the root folder.
      strip: 1 + rootParts.length,
      strict: true,
      // `path` is the name before `strip`, so the prefix is removed here first.
      filter: (path, entry) => {
        const rel = path.slice(path.indexOf('/') + 1);
        if (!path.includes('/') || !rel.startsWith(rootPrefix)) return false;
        rootFound = true;
        const name = rel.slice(rootPrefix.length);
        if (!name) return false;
        const rule = entryRule(name, 0);
        if (rule) refuse(rule === 'NODE_MODULES' ? rule : 'UNSAFE_ARCHIVE');
        if (entry.type === 'Directory') return true;
        // Symlinks, hard links, devices and FIFOs.
        if (!FILE_TYPES.has(entry.type)) refuse('UNSAFE_ARCHIVE');
        if (isPackageManagerConfig(name)) {
          removed.push(name);
          return false;
        }
        if (++files > SOURCE_MAX_FILES) refuse('TOO_MANY_FILES');
        // A tar header's size is the exact byte count of the entry.
        bytes += entry.size;
        if (bytes > ZIP_MAX_UNCOMPRESSED_BYTES) refuse('REPO_TOO_LARGE');
        return true;
      },
    });
  } catch (err) {
    if (refusal) throw refusal;
    const code = (err as { code?: unknown }).code;
    throw typeof code === 'string' && code.startsWith('TAR_') ? new ApiError('UNSAFE_ARCHIVE') : err;
  }
  if (refusal) throw refusal;
  if (!rootFound) throw new ApiError('ROOT_NOT_FOUND', { folder: root });
  return { files, bytes, removed };
}
