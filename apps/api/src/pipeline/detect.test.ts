import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { badResolved, badSpec, detect } from './detect.js';

const root = mkdtempSync(join(tmpdir(), 'ship-detect-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

function tree(files: Record<string, unknown>): string {
  const dir = join(root, `t${n++}`);
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), typeof data === 'string' ? data : JSON.stringify(data));
  }
  return dir;
}

const REG = 'https://registry.npmjs.org/';
const lock = (resolved = `${REG}vite/-/vite-8.4.2.tgz`) => ({
  lockfileVersion: 3,
  packages: { '': { name: 'x' }, 'node_modules/vite': { version: '8.4.2', resolved } },
});

async function run(files: Record<string, unknown>) {
  const lines: string[] = [];
  try {
    return { result: await detect(tree(files), (l) => lines.push(l)), lines };
  } catch (err) {
    return { error: (err as { code: string }).code, lines };
  }
}

describe('detect', () => {
  it('Vite (devDependencies) with a lockfile → dist, npm ci', async () => {
    const { result } = await run({ 'package.json': { devDependencies: { vite: '^8.0.0' } }, 'package-lock.json': lock() });
    expect(result).toEqual({ framework: 'vite', outDir: 'dist' });
  });

  it('CRA → build', async () => {
    const { result } = await run({ 'package.json': { dependencies: { 'react-scripts': '5.0.1' } }, 'package-lock.json': lock() });
    expect(result).toEqual({ framework: 'cra', outDir: 'build' });
  });

  it('plain static: index.html and no package.json', async () => {
    const { result } = await run({ 'index.html': '<p>hi</p>' });
    expect(result).toEqual({ framework: 'static', outDir: '' });
  });

  it('Q4: index.html with a package.json that has no supported tool is static', async () => {
    const { result } = await run({ 'index.html': 'x', 'package.json': { dependencies: { lodash: '^4.0.0' } } });
    expect(result?.framework).toBe('static');
  });

  it('Next.js is refused before Vite', async () => {
    const { error } = await run({ 'package.json': { dependencies: { next: '15.0.0', vite: '8.0.0' } }, 'index.html': 'x' });
    expect(error).toBe('UNSUPPORTED_NEXT');
  });

  it('nothing to serve → UNSUPPORTED', async () => {
    expect((await run({ 'README.md': 'hi' })).error).toBe('UNSUPPORTED');
  });

  it('Vite or CRA without a lockfile → LOCKFILE_MISSING (npm install would fetch before any check)', async () => {
    expect((await run({ 'package.json': { devDependencies: { vite: '8.0.0' } } })).error).toBe('LOCKFILE_MISSING');
    expect((await run({ 'package.json': { dependencies: { 'react-scripts': '5.0.1' } } })).error).toBe('LOCKFILE_MISSING');
  });

  it('warns about yarn and pnpm lockfiles', async () => {
    const { lines } = await run({ 'package.json': { devDependencies: { vite: '8.0.0' } }, 'package-lock.json': lock(), 'yarn.lock': '' });
    expect(lines.join('\n')).toMatch(/yarn\.lock/);
  });

  it('a lockfile entry resolved outside the npm registry → LOCKFILE_SOURCE', async () => {
    const files = { 'package.json': { devDependencies: { vite: '8.0.0' } } };
    for (const resolved of ['http://169.254.169.254/x.tgz', 'https://registry.npmjs.org.evil.com/x.tgz', 'git+ssh://git@github.com/a/b.git']) {
      expect((await run({ ...files, 'package-lock.json': lock(resolved) })).error).toBe('LOCKFILE_SOURCE');
    }
  });

  it.each(['git+https://github.com/a/b.git', 'file:../x', 'link:../x', 'https://example.com/x.tgz', 'a/b', 'github:a/b'])(
    'package.json spec %s → LOCKFILE_SOURCE',
    async (spec) => {
      const pkg = { devDependencies: { vite: '8.0.0', other: spec } };
      expect((await run({ 'package.json': pkg, 'package-lock.json': lock() })).error).toBe('LOCKFILE_SOURCE');
    },
  );

  it('checks npm-shrinkwrap.json too (npm prefers it), and counts it as a lockfile', async () => {
    const pkg = { devDependencies: { vite: '8.0.0' } };
    expect((await run({ 'package.json': pkg, 'npm-shrinkwrap.json': lock('http://10.0.0.1/x.tgz'), 'package-lock.json': lock() })).error).toBe(
      'LOCKFILE_SOURCE',
    );
    expect((await run({ 'package.json': pkg, 'npm-shrinkwrap.json': lock() })).result?.framework).toBe('vite');
  });

  it('refuses npm workspaces, whose package.json files are not checked', async () => {
    const pkg = { devDependencies: { vite: '8.0.0' }, workspaces: ['packages/*'] };
    expect((await run({ 'package.json': pkg, 'package-lock.json': lock() })).error).toBe('LOCKFILE_SOURCE');
  });

  it('accepts a package.json saved with a BOM', async () => {
    const pkg = '\uFEFF' + JSON.stringify({ dependencies: { next: '15.0.0' } });
    expect((await run({ 'package.json': pkg })).error).toBe('UNSUPPORTED_NEXT');
  });

  it('invalid package.json JSON fails at detect', async () => {
    expect((await run({ 'package.json': '{ nope', 'index.html': 'x' })).error).toBe('BUILD_FAILED');
  });
});

describe('badSpec', () => {
  it('accepts ranges, tags and npm aliases', () => {
    const deps = { a: '^1.2.3', b: '>=1 <2 || 3.x', c: 'latest', d: '*', e: '', f: 'npm:@scope/pkg@^1.0.0', g: '1.0.0-beta.1' };
    expect(badSpec({ dependencies: deps })).toBeNull();
  });

  it('checks overrides, allowing $ references', () => {
    expect(badSpec({ overrides: { foo: '1.0.0', bar: { baz: '$baz' } } })).toBeNull();
    expect(badSpec({ overrides: { bar: { baz: 'git+https://x/y.git' } } })).toBe('baz@git+https://x/y.git');
  });
});

describe('badResolved', () => {
  it('catches a v1 git version without a resolved field', () => {
    expect(badResolved({ lockfileVersion: 1, dependencies: { a: { version: 'github:a/b#abc' } } })).toBe('github:a/b#abc');
  });

  it('catches a resolved key spelled with a JSON escape', () => {
    expect(badResolved(JSON.parse('{"packages":{"x":{"resol\\u0076ed":"http://evil/x.tgz"}}}'))).toBe('http://evil/x.tgz');
  });
});
