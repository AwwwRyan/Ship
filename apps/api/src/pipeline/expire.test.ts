import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db.js';
import { boot, reconcileSites } from './expire.js';

const root = mkdtempSync(join(tmpdir(), 'ship-expire-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let db: Db;
let sitesDir: string;
let n = 0;

beforeEach(() => {
  db = openDb(':memory:');
  sitesDir = join(root, `sites${n++}`);
  mkdirSync(sitesDir);
});

function add(id: string, fields: Record<string, unknown>) {
  db.prepare(
    `INSERT INTO deployments (id, label, source_type, source_ref, status, owner_ip_hash, manage_token_hash, created_at, live_at, ended_at)
     VALUES (@id, @label, 'zip', 'x.zip', @status, 'ip', 'h', 1, @live_at, @ended_at)`,
  ).run({ id, label: `site-${id}`, status: 'live', live_at: 1, ended_at: null, ...fields });
}

const site = (name: string) => {
  mkdirSync(join(sitesDir, name));
  writeFileSync(join(sitesDir, name, 'index.html'), name);
};

describe('reconcileSites', () => {
  it('restores a missing label folder from .old-*', async () => {
    add('aaaa', {});
    site('.old-aaaa-100');
    await reconcileSites(db, sitesDir);
    expect(readdirSync(sitesDir)).toEqual(['site-aaaa']);
  });

  it('deletes a folder with no live row, and keeps live ones and dot folders', async () => {
    add('aaaa', {});
    add('bbbb', { status: 'departed', ended_at: 5 });
    site('site-aaaa');
    site('site-bbbb');
    site('orphan-cccc');
    site('.incoming-dddd');
    await reconcileSites(db, sitesDir);
    expect(readdirSync(sitesDir).sort()).toEqual(['.incoming-dddd', 'site-aaaa']);
  });
});

describe('boot', () => {
  it('ends interrupted first deploys and returns redeploys to live', async () => {
    add('aaaa', { status: 'building', live_at: null });
    add('bbbb', { status: 'queued', live_at: null });
    add('cccc', { status: 'building' }); // a redeploy: it has been live
    add('dddd', { status: 'scuttled', live_at: null, ended_at: 3 });
    site('site-cccc');
    const builds = join(root, `builds${n++}`);
    mkdirSync(join(builds, 'aaaa', 'src'), { recursive: true });

    await boot(db, sitesDir, builds, 99);

    const rows = db.prepare('SELECT id, status, error_code, ended_at FROM deployments ORDER BY id').all();
    expect(rows).toEqual([
      { id: 'aaaa', status: 'failed', error_code: 'INTERRUPTED', ended_at: 99 },
      { id: 'bbbb', status: 'failed', error_code: 'INTERRUPTED', ended_at: 99 },
      { id: 'cccc', status: 'live', error_code: 'INTERRUPTED', ended_at: null },
      { id: 'dddd', status: 'scuttled', error_code: null, ended_at: 3 },
    ]);
    expect(existsSync(join(sitesDir, 'site-cccc'))).toBe(true);
    expect(readdirSync(builds)).toEqual([]);
  });

  // Root ignores folder permissions, so the folder below would be removable after all.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'logs a build folder it cannot remove and still finishes; keeps BUILDS_DIR and lost+found',
    async () => {
      const builds = join(root, `builds${n++}`);
      const stuck = join(builds, 'abcd', 'src');
      mkdirSync(stuck, { recursive: true });
      writeFileSync(join(stuck, 'owned-by-the-build.js'), 'x');
      mkdirSync(join(builds, 'lost+found'));
      chmodSync(stuck, 0o500); // like files owned by BUILD_UID when the cleanup container couldn't run
      const warnings: unknown[] = [];
      try {
        await boot(db, sitesDir, builds, 99, undefined, { warn: (...args: unknown[]) => warnings.push(args) });
        expect(warnings).toHaveLength(1);
        expect(readdirSync(builds).sort()).toEqual(['abcd', 'lost+found']);
      } finally {
        chmodSync(stuck, 0o700);
      }
    },
  );
});
