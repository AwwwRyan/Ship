import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ErrorCode } from '@ship/shared';
import { makeZip, type ZipEntry } from '../test/makeZip.js';
import { entryRule, extractZip, precheckZip } from './extract.js';

const root = mkdtempSync(join(tmpdir(), 'ship-extract-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const MB = 1024 * 1024;
let n = 0;

function zipFile(entries: ZipEntry[] | Buffer): string {
  const file = join(root, `z${n++}.zip`);
  writeFileSync(file, Buffer.isBuffer(entries) ? entries : makeZip(entries));
  return file;
}

/** Runs the admission precheck, then extraction, like the real flow. */
async function unpack(entries: ZipEntry[] | Buffer) {
  const file = zipFile(entries);
  const dest = join(root, `out${n++}`, 'src');
  const { prefix } = await precheckZip(file);
  await extractZip(file, dest, prefix);
  return dest;
}

async function codeOf(promise: Promise<unknown>): Promise<ErrorCode | 'ok'> {
  try {
    await promise;
    return 'ok';
  } catch (err) {
    const code = (err as { code?: ErrorCode }).code;
    if (!code) throw err;
    return code;
  }
}

const files = (count: number, prefix = '') =>
  Array.from({ length: count }, (_, i) => ({ name: `${prefix}f${i}.txt`, data: 'x' }));

describe('extraction fixtures that must be refused', () => {
  const cases: [string, ZipEntry[], ErrorCode][] = [
    ['zip-slip with ../', [{ name: '../evil.html', data: 'x' }], 'ZIP_INVALID'],
    ['zip-slip deeper in the path', [{ name: 'site/../../evil.html', data: 'x' }], 'ZIP_INVALID'],
    ['zip-slip with backslashes', [{ name: '..\\..\\evil.html', data: 'x' }], 'ZIP_INVALID'],
    ['absolute path', [{ name: '/etc/evil', data: 'x' }], 'ZIP_INVALID'],
    ['Windows drive path', [{ name: 'C:/evil', data: 'x' }], 'ZIP_INVALID'],
    ['Windows drive-relative path', [{ name: 'C:evil', data: 'x' }], 'ZIP_INVALID'],
    ['symlink entry', [{ name: 'link', data: '/etc/passwd', mode: 0o120777 }], 'ZIP_INVALID'],
    ['symlink folder entry', [{ name: 'dir/', mode: 0o120777 }], 'ZIP_INVALID'],
    ['FIFO entry', [{ name: 'pipe', data: '', mode: 0o010644 }], 'ZIP_INVALID'],
    ['device entry', [{ name: 'dev', data: '', mode: 0o020644 }], 'ZIP_INVALID'],
    ['control character in a name', [{ name: 'a\x01.html', data: 'x' }], 'ZIP_INVALID'],
    ['node_modules at the root', [{ name: 'node_modules/x/index.js', data: 'x' }], 'NODE_MODULES'],
    ['node_modules nested', [{ name: 'site/a/node_modules/', }], 'NODE_MODULES'],
    ['501 files', files(501), 'TOO_MANY_FILES'],
    ['2,001 entries, folders included', Array.from({ length: 2001 }, (_, i) => ({ name: `d${i}/` })), 'TOO_MANY_FILES'],
    ['51 MB declared', [{ name: 'big.bin', data: 'x', declaredSize: 51 * MB }], 'ZIP_INVALID'],
  ];

  for (const [title, entries, code] of cases) {
    it(`${title} → ${code}`, async () => {
      expect(await codeOf(precheckZip(zipFile(entries)))).toBe(code);
      // Extraction applies the same rules without the precheck.
      const dest = join(root, `direct${n++}`);
      expect(await codeOf(extractZip(zipFile(entries), dest, ''))).not.toBe('ok');
      expect(existsSync(join(root, 'evil.html'))).toBe(false);
      // 501 files take about 1 s alone and over 5 s with every test file running at once.
    }, 20_000);
  }

  it('not a zip → ZIP_INVALID', async () => {
    expect(await codeOf(precheckZip(zipFile(Buffer.from('<html>not a zip</html>'))))).toBe('ZIP_INVALID');
    expect(await codeOf(precheckZip(zipFile(Buffer.alloc(0))))).toBe('ZIP_INVALID');
  });

  it('a truncated zip → ZIP_INVALID', async () => {
    const whole = makeZip([{ name: 'index.html', data: 'x'.repeat(5000) }]);
    expect(await codeOf(precheckZip(zipFile(whole.subarray(0, 100))))).toBe('ZIP_INVALID');
  });

  it('a size header that lies → ZIP_INVALID at extraction', async () => {
    const entries = [{ name: 'index.html', data: 'x'.repeat(100_000), declaredSize: 10 }];
    expect(await codeOf(unpack(entries))).toBe('ZIP_INVALID');
  });

  it('51 MB actually written → ZIP_INVALID, counted while extracting', async () => {
    const big = zipFile([{ name: 'big.bin', data: Buffer.alloc(51 * MB) }]);
    expect(await codeOf(extractZip(big, join(root, `big${n++}`), ''))).toBe('ZIP_INVALID');
  });

  it('a duplicate name never overwrites the first file', async () => {
    const entries = [
      { name: 'index.html', data: 'first' },
      { name: 'index.html', data: 'second' },
    ];
    expect(await codeOf(unpack(entries))).toBe('ZIP_INVALID');
  });
});

describe('extraction that succeeds', () => {
  it('does not count folder entries as files', async () => {
    const entries: ZipEntry[] = [...files(500, 'a/'), { name: 'a/' }, { name: 'a/b/' }, { name: 'a/c/' }];
    expect(await codeOf(precheckZip(zipFile(entries)))).toBe('ok');
  });

  it('strips one top-level folder (SPEC 3.3)', async () => {
    const dest = await unpack([
      { name: 'my-site/' },
      { name: 'my-site/index.html', data: '<h1>hi</h1>' },
      { name: 'my-site/css/style.css', data: 'h1{}' },
    ]);
    expect(readdirSync(dest).sort()).toEqual(['css', 'index.html']);
    expect(readFileSync(join(dest, 'index.html'), 'utf8')).toBe('<h1>hi</h1>');
  });

  it('never writes .npmrc, .yarnrc or .yarnrc.yml, at any depth, and reports them', async () => {
    const file = zipFile([
      { name: 'site/index.html', data: 'x' },
      { name: 'site/.npmrc', data: 'registry=http://10.0.0.1/' },
      { name: 'site/.yarnrc', data: 'registry "http://10.0.0.1/"' },
      { name: 'site/sub/.yarnrc.yml', data: 'npmRegistryServer: http://10.0.0.1/' },
    ]);
    const dest = join(root, `out${n++}`, 'src');
    const result = await extractZip(file, dest, (await precheckZip(file)).prefix);
    expect(readdirSync(dest, { recursive: true })).toEqual(['index.html']);
    expect(result).toMatchObject({ files: 1, removed: ['.npmrc', '.yarnrc', 'sub/.yarnrc.yml'] });
  });

  it('keeps the layout when files sit at the root', async () => {
    const dest = await unpack([
      { name: 'index.html', data: 'x' },
      { name: 'css/style.css', data: 'y' },
    ]);
    expect(readdirSync(dest).sort()).toEqual(['css', 'index.html']);
  });

  it('ignores the __MACOSX folder Finder adds', async () => {
    const dest = await unpack([
      { name: 'site/index.html', data: 'x' },
      { name: '__MACOSX/site/._index.html', data: 'junk' },
    ]);
    expect(readdirSync(dest)).toEqual(['index.html']);
  });

  it('allows names that only start with two dots', async () => {
    const dest = await unpack([{ name: '..well-known.txt', data: 'x' }, { name: 'index.html', data: 'y' }]);
    expect(readdirSync(dest).sort()).toEqual(['..well-known.txt', 'index.html']);
  });
});

describe('entryRule', () => {
  it('accepts plain files and folders, with or without a stored type', () => {
    expect(entryRule('a/b.html', 0o100644)).toBeNull();
    expect(entryRule('a/', 0o040755)).toBeNull();
    expect(entryRule('a.html', 0)).toBeNull();
  });
});
