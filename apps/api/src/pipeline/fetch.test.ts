import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { create, WriteEntry } from 'tar';
import { makeTarball, type TarEntry } from '../test/makeTarball.js';
import { extractTarball } from './fetch.js';

const MB = 1024 * 1024;
let dir: string;
let dest: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ship-fetch-'));
  dest = join(dir, 'src');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (entries: TarEntry[], root = '/', opts?: Parameters<typeof makeTarball>[1]) =>
  extractTarball(makeTarball(entries, opts), dest, root);
const code = (p: Promise<unknown>) => p.then(() => 'ok', (err: { code?: string }) => err.code);
const tree = () => readdirSync(dest, { recursive: true }).map(String).map((p) => p.replace(/\\/g, '/')).sort();

describe('extractTarball', () => {
  it('strips the owner-repo-sha folder', async () => {
    const result = await run([{ path: '', type: 'Directory' }, { path: 'index.html', data: '<h1>hi' }, { path: 'css/a.css', data: 'a{}' }]);
    expect(tree()).toEqual(['css', 'css/a.css', 'index.html']);
    expect(readFileSync(join(dest, 'index.html'), 'utf8')).toBe('<h1>hi');
    expect(result).toEqual({ files: 2, bytes: 9, removed: [] });
  });

  it('extracts only the root folder, and counts only its files', async () => {
    const outside = Array.from({ length: 600 }, (_, i) => ({ path: `other/${i}.txt`, data: 'x' }));
    const result = await run([...outside, { path: 'site/', type: 'Directory' }, { path: 'site/index.html', data: 'hi' }, { path: 'site/docs/a.html', data: 'a' }], '/site');
    expect(tree()).toEqual(['docs', 'docs/a.html', 'index.html']);
    expect(result.files).toBe(2);
  });

  it('finds a nested root folder', async () => {
    await run([{ path: 'a/b/index.html', data: 'hi' }], '/a/b');
    expect(tree()).toEqual(['index.html']);
  });

  it('refuses a missing root folder, and a file in its place', async () => {
    await expect(run([{ path: 'index.html', data: 'hi' }], '/site')).rejects.toThrow("There's no /site folder in this repo.");
    expect(await code(run([{ path: 'site', data: 'hi' }], '/site'))).toBe('ROOT_NOT_FOUND');
    expect(await code(run([{ path: 'sites/index.html', data: 'hi' }], '/site'))).toBe('ROOT_NOT_FOUND');
  });

  it('refuses symlinks and hard links', async () => {
    expect(await code(run([{ path: 'index.html', type: 'SymbolicLink', linkpath: '/etc/passwd' }]))).toBe('UNSAFE_ARCHIVE');
    expect(await code(run([{ path: 'a.txt', data: 'a' }, { path: 'b.txt', type: 'Link', linkpath: 'a.txt' }]))).toBe('UNSAFE_ARCHIVE');
    expect(existsSync(join(dest, 'index.html'))).toBe(false);
  });

  it('ignores links outside the root folder', async () => {
    await run([{ path: 'other/link', type: 'SymbolicLink', linkpath: '/etc' }, { path: 'site/index.html', data: 'hi' }], '/site');
    expect(tree()).toEqual(['index.html']);
  });

  it('refuses node_modules anywhere in the root folder', async () => {
    expect(await code(run([{ path: 'a/node_modules/x/index.js', data: '' }]))).toBe('NODE_MODULES');
  });

  // (tar itself turns `\\` into `/` on Windows, so that case is platform-dependent and covered by entryRule's tests.)
  it('refuses names Windows would misread', async () => {
    expect(await code(run([{ path: 'a:b.txt', data: '' }]))).toBe('UNSAFE_ARCHIVE');
  });

  it('refuses more than 500 files', async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ path: `${i}.txt`, data: 'x' }));
    expect(await code(run(many))).toBe('TOO_MANY_FILES');
  });

  it('refuses more than 50 MB unpacked by header size, before writing it', async () => {
    expect(await code(run([{ path: 'big.bin', data: new Uint8Array(51 * MB) }]))).toBe('REPO_TOO_LARGE');
    expect(existsSync(join(dest, 'big.bin'))).toBe(false);
  });

  it('stops a download over 100 MB, even outside the root folder', async () => {
    const huge = [{ path: 'other/big.bin', data: new Uint8Array(101 * MB) }, { path: 'site/index.html', data: 'hi' }];
    expect(await code(run(huge, '/site', { gzip: false }))).toBe('REPO_TOO_LARGE');
  });

  it('refuses a gzip bomb (tar stops past 1000x the compressed size)', async () => {
    const bomb = Array.from({ length: 3 }, (_, i) => ({ path: `other/${i}.bin`, data: new Uint8Array(100 * MB) }));
    expect(await code(run(bomb, '/site'))).toBe('UNSAFE_ARCHIVE');
  });

  it('stops at 1 GB unpacked in total by header size, even outside the root folder', async () => {
    // The body is made only as tar reads it; the refusal must come from the header, before any of it.
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled += MB;
        c.enqueue(new Uint8Array(MB));
      },
    });
    const huge = create({}, [new WriteEntry({ path: 'x/other/huge.bin', size: 1100 * MB }, body)]);
    expect(await code(extractTarball(huge, dest, '/site'))).toBe('REPO_TOO_LARGE');
    expect(pulled).toBeLessThan(100 * MB);
  });

  it('skips package manager config with a note', async () => {
    const result = await run([{ path: '.npmrc', data: 'registry=http://10.0.0.1' }, { path: 'app/.yarnrc.yml', data: '' }, { path: 'index.html', data: 'hi' }]);
    expect(tree()).toEqual(['index.html']);
    expect(result.removed).toEqual(['.npmrc', 'app/.yarnrc.yml']);
  });

  it('turns a broken archive into UNSAFE_ARCHIVE or a plain error, never a partial success', async () => {
    const garbage = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3, 4]));
        c.close();
      },
    });
    await expect(extractTarball(garbage, dest, '/')).rejects.toBeTruthy();
  });
});
