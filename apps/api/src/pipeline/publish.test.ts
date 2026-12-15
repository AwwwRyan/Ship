import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ErrorCode } from '@ship/shared';
import { badgeTag, injectBadge, OUTPUT_MAX_ENTRIES, publish, validateOutput } from './publish.js';

const root = mkdtempSync(join(tmpdir(), 'ship-publish-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

function tree(files: Record<string, string | Buffer>): string {
  const dir = join(root, `t${n++}`);
  mkdirSync(dir);
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), data);
  }
  return dir;
}

async function codeOf(p: Promise<unknown>): Promise<ErrorCode | 'ok'> {
  try {
    await p;
    return 'ok';
  } catch (err) {
    const code = (err as { code?: ErrorCode }).code;
    if (!code) throw err;
    return code;
  }
}

const noLog = () => {};
const many = (count: number) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`f${i}.js`, 'x']));

describe('validateOutput', () => {
  it('lists allowed files with sizes', async () => {
    const dir = tree({ 'index.html': '<p>hi</p>', 'assets/app.JS': 'x' });
    const files = await validateOutput(dir, 'built', noLog);
    expect(files.map((f) => f.rel).sort()).toEqual(['assets/app.JS', 'index.html']);
    expect(files.find((f) => f.rel === 'index.html')!.size).toBe(9);
  });

  it('fails built output on a file outside the allowlist', async () => {
    const dir = tree({ 'index.html': 'x', 'shell.php': 'x' });
    await expect(validateOutput(dir, 'built', noLog)).rejects.toThrow('(.php)');
  });

  it('skips other files and dotfiles for static sites with one log line (Q3)', async () => {
    const dir = tree({ 'index.html': 'x', 'README.md': 'x', LICENSE: 'x', '.gitignore': 'x', '.github/workflows/ci.yml': 'x' });
    const lines: string[] = [];
    const files = await validateOutput(dir, 'static', (l) => lines.push(l));
    expect(files.map((f) => f.rel)).toEqual(['index.html']);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Skipped 4 file/);
  });

  it('needs an index.html at the root', async () => {
    expect(await codeOf(validateOutput(tree({ 'sub/index.html': 'x' }), 'built', noLog))).toBe('NO_INDEX');
  });

  it('refuses 201 files', async () => {
    expect(await codeOf(validateOutput(tree({ 'index.html': 'x', ...many(200) }), 'built', noLog))).toBe('OUTPUT_TOO_MANY');
    expect(await codeOf(validateOutput(tree({ 'index.html': 'x', ...many(199) }), 'built', noLog))).toBe('ok');
  });

  it('refuses endless empty folders, counting every entry', async () => {
    const dir = tree({ 'index.html': 'x' });
    for (let i = 0; i < OUTPUT_MAX_ENTRIES; i++) mkdirSync(join(dir, `d${i}`));
    expect(await codeOf(validateOutput(dir, 'built', noLog))).toBe('OUTPUT_TOO_MANY');
  });

  it('refuses more than 20 MB', async () => {
    const dir = tree({ 'index.html': 'x', 'a.mp4': Buffer.alloc(10 * 1024 * 1024), 'b.mp4': Buffer.alloc(10 * 1024 * 1024) });
    expect(await codeOf(validateOutput(dir, 'built', noLog))).toBe('OUTPUT_TOO_LARGE');
  });

  it('refuses a symlink, for static sites too', async (ctx) => {
    const dir = tree({ 'index.html': 'x' });
    try {
      symlinkSync(join(dir, 'index.html'), join(dir, 'link.html'), 'file');
    } catch {
      ctx.skip(); // Windows without developer mode can't create symlinks
    }
    expect(await codeOf(validateOutput(dir, 'static', noLog))).toBe('OUTPUT_DISALLOWED');
  });

  it('refuses an output folder that is itself a symlink, without following it', async () => {
    const elsewhere = tree({ 'index.html': 'secret', 'keys.json': '{}' });
    const dir = join(root, `t${n++}`);
    symlinkSync(elsewhere, dir, 'junction'); // a junction needs no developer mode on Windows
    expect(await codeOf(validateOutput(dir, 'built', noLog))).toBe('OUTPUT_DISALLOWED');
  });

  it('a missing output folder is NO_INDEX', async () => {
    expect(await codeOf(validateOutput(join(root, 'no-such-dist'), 'built', noLog))).toBe('NO_INDEX');
  });

  it.skipIf(process.platform === 'win32')('refuses a FIFO', async () => {
    const dir = tree({ 'index.html': 'x' });
    execFileSync('mkfifo', [join(dir, 'pipe.txt')]);
    expect(await codeOf(validateOutput(dir, 'built', noLog))).toBe('OUTPUT_DISALLOWED');
  });
});

describe('injectBadge', () => {
  const tag = '<script data-ship></script>';

  it('goes before the last </body>', () => {
    expect(injectBadge('<body><p>&lt;/body&gt;</p></body><!-- </body> --></html>', tag)).toBe(
      `<body><p>&lt;/body&gt;</p></body><!-- ${tag}</body> --></html>`,
    );
    expect(injectBadge('<body>a</body></html>', tag)).toBe(`<body>a${tag}</body></html>`);
  });

  it('matches uppercase </BODY>', () => {
    expect(injectBadge('<BODY>a</BODY>', tag)).toBe(`<BODY>a${tag}</BODY>`);
  });

  it('keeps its place after text whose lowercase is longer (İ)', () => {
    expect(injectBadge('<body>İİİ</body>', tag)).toBe(`<body>İİİ${tag}</body>`);
  });

  it('appends when there is no </body>', () => {
    expect(injectBadge('<p>a', tag)).toBe(`<p>a${tag}`);
  });

  it('carries the id and expiry and loads from the app origin', () => {
    expect(badgeTag('https://ship.example.dev', 'ab2c', 123)).toBe(
      '<script src="https://ship.example.dev/badge.js" data-ship="ab2c" data-expires="123" defer></script>',
    );
  });
});

describe('publish', () => {
  async function run(stillWanted: boolean, setgid = false) {
    const src = tree({ 'index.html': '<body>hi</body>', 'about/index.htm': '<p>a', 'css/a.css': 'b{}' });
    const sitesDir = join(root, `sites${n++}`);
    mkdirSync(sitesDir);
    if (setgid) chmodSync(sitesDir, 0o2750); // production SITES_DIR: group caddy, setgid
    const files = await validateOutput(src, 'static', noLog);
    const ok = await publish({ srcDir: src, files, sitesDir, id: 'ab2c', label: 'site-ab2c', badge: '<b/>', stillWanted: () => stillWanted });
    return { ok, sitesDir, site: join(sitesDir, 'site-ab2c') };
  }

  it('publishes with the badge in every HTML file and nothing left behind', async () => {
    const { ok, sitesDir, site } = await run(true);
    expect(ok).toBe(true);
    expect(readFileSync(join(site, 'index.html'), 'utf8')).toBe('<body>hi<b/></body>');
    expect(readFileSync(join(site, 'about/index.htm'), 'utf8')).toBe('<p>a<b/>');
    expect(readFileSync(join(site, 'css/a.css'), 'utf8')).toBe('b{}');
    expect(readdirSync(sitesDir)).toEqual(['site-ab2c']);
  });

  it.skipIf(process.platform === 'win32')('sets files to 0640 and folders to 0750', async () => {
    const { site } = await run(true);
    expect(statSync(site).mode & 0o777).toBe(0o750);
    expect(statSync(join(site, 'css')).mode & 0o777).toBe(0o750);
    expect(statSync(join(site, 'css/a.css')).mode & 0o777).toBe(0o640);
    expect(statSync(join(site, 'index.html')).mode & 0o777).toBe(0o640);
  });

  it.skipIf(process.platform === 'win32')('keeps the setgid of the sites folder, so files keep its group', async () => {
    const { site } = await run(true, true);
    expect(statSync(site).mode & 0o2000).toBe(0o2000);
    expect(statSync(join(site, 'css')).mode & 0o2000).toBe(0o2000);
  });

  it('discards the build when the row was scuttled or expired meanwhile', async () => {
    const { ok, sitesDir } = await run(false);
    expect(ok).toBe(false);
    expect(existsSync(sitesDir) && readdirSync(sitesDir)).toEqual([]);
  });
});
