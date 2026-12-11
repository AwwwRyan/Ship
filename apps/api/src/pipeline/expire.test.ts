import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type Db } from '../db.js';
import { testServer } from '../test/server.js';
import { boot, reconcileSites, runExpiry, SWEEP_AGE_MS } from './expire.js';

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

describe('runExpiry (the 5-minute job)', () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  let server: Awaited<ReturnType<typeof testServer>>;
  beforeAll(async () => {
    server = await testServer();
  });
  afterAll(() => server.close());
  const ship = () => server.app.ship;
  const now = Date.now();

  function row(id: string, fields: Record<string, unknown>) {
    ship()
      .db.prepare(
        `INSERT INTO deployments (id, label, source_type, source_ref, status, owner_ip_hash, manage_token_hash, created_at, live_at, expires_at, ended_at)
         VALUES (@id, @label, 'zip', 'x.zip', @status, 'ip', 'h', 1, @live_at, @expires_at, @ended_at)`,
      )
      .run({ id, label: `site-${id}`, status: 'live', live_at: now - DAY, expires_at: null, ended_at: null, ...fields });
  }
  const statusOf = (id: string) => ship().db.prepare('SELECT status, ended_at FROM deployments WHERE id = ?').get(id);
  const folder = (base: string, name: string, ageMs = 0) => {
    mkdirSync(join(base, name), { recursive: true });
    writeFileSync(join(base, name, 'index.html'), name);
    const at = new Date(now - ageMs);
    utimesSync(join(base, name), at, at);
  };

  it('departs live sites past their expiry: files gone, departed, ended; others untouched', async () => {
    const { sitesDir } = server.config;
    row('exp1', { expires_at: now - 1 });
    row('exp2', { expires_at: now + HOUR });
    row('exp3', { status: 'building', expires_at: now - 1 }); // mid-redeploy: still departs
    for (const id of ['exp1', 'exp2', 'exp3']) folder(sitesDir, `site-${id}`);
    await runExpiry(ship(), now);
    expect(statusOf('exp1')).toEqual({ status: 'departed', ended_at: now });
    expect(statusOf('exp2')).toEqual({ status: 'live', ended_at: null });
    expect(statusOf('exp3')).toEqual({ status: 'departed', ended_at: now });
    expect(existsSync(join(sitesDir, 'site-exp1'))).toBe(false);
    expect(existsSync(join(sitesDir, 'site-exp2'))).toBe(true);
    expect(existsSync(join(sitesDir, 'site-exp3'))).toBe(false);
    // The departed page answers on the dead subdomain, with 404.
    const res = await server.app.inject({ method: 'GET', url: '/', headers: { host: 'site-exp1.ship.localhost:3001' } });
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('This shipment has departed.');
  });

  it('sweeps temp folders older than 10 minutes, but never a running or queued build', async () => {
    const { sitesDir, buildsDir } = server.config;
    const old = SWEEP_AGE_MS + 60_000;
    folder(sitesDir, '.incoming-swp1', old);
    folder(sitesDir, '.old-swp2-1', old);
    folder(sitesDir, '.incoming-swp3'); // a publish in progress
    folder(buildsDir, 'swp4', old); // left over
    folder(buildsDir, 'swp5'); // fresh: an upload still streaming
    folder(buildsDir, 'swp6', old); // a zip waiting its turn
    ship().db.prepare(`UPDATE settings SET value = '1' WHERE key = 'paused'`).run();
    ship().queue.push('swp6');
    try {
      await runExpiry(ship(), now);
    } finally {
      ship().queue.remove('swp6');
      ship().db.prepare(`UPDATE settings SET value = '0' WHERE key = 'paused'`).run();
    }
    expect(readdirSync(sitesDir).filter((n) => n.includes('swp'))).toEqual(['.incoming-swp3']);
    expect(readdirSync(buildsDir).sort()).toEqual(['swp5', 'swp6']);
  });

  it('purges rows ended over 7 days ago with their logs, and build attempts older than 24 hours', async () => {
    const { db } = ship();
    row('prg1', { status: 'departed', ended_at: now - 7 * DAY - 1 });
    row('prg2', { status: 'departed', ended_at: now - 7 * DAY + HOUR });
    for (const id of ['prg1', 'prg2']) ship().logbus.write(id, 'fetch', 'a line');
    const attempt = db.prepare(`INSERT INTO build_attempts (deployment_id, owner_ip_hash, started_at) VALUES (?, 'ip', ?)`);
    attempt.run('prg1', now - DAY - 1);
    attempt.run('prg2', now - DAY + HOUR);
    await runExpiry(ship(), now);
    const ids = (sql: string) => (db.prepare(sql).all() as { id: string }[]).map((r) => r.id);
    expect(ids(`SELECT id FROM deployments WHERE id LIKE 'prg%'`)).toEqual(['prg2']);
    expect(ids(`SELECT deployment_id id FROM build_logs WHERE deployment_id LIKE 'prg%'`)).toEqual(['prg2']);
    expect(ids(`SELECT deployment_id id FROM build_attempts WHERE deployment_id LIKE 'prg%'`)).toEqual(['prg2']);
  });
});
