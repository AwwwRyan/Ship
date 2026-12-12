import { beforeEach, describe, expect, it } from 'vitest';
import {
  BUILD_ATTEMPT_WINDOW_MS,
  DEMO_EXTRA_SLOTS,
  DISK_MIN_FREE_BYTES,
  GLOBAL_LIVE_CAP,
  type ErrorCode,
} from '@ship/shared';
import { openDb, type Db } from './db.js';
import type { Person } from './identity.js';
import { admit, checkLimits, formatWait, type Admission } from './limits.js';

const NOW = 1_800_000_000_000;
const DISK = DISK_MIN_FREE_BYTES * 10;
const me: Person = { ipHash: 'me', githubId: null };
const other: Person = { ipHash: 'other', githubId: null };

let db: Db;
let n = 0;

beforeEach(() => {
  db = openDb(':memory:');
});

function add(person: Person, fields: Partial<Record<string, unknown>> = {}) {
  const id = `d${n++}`;
  db.prepare(
    `INSERT INTO deployments (id, label, source_type, source_ref, status, owner_ip_hash,
       owner_github_id, manage_token_hash, created_at, live_at, ended_at)
     VALUES (@id, @label, 'zip', 'x.zip', @status, @ipHash, @githubId, 'h', @now, @live_at, @ended_at)`,
  ).run({
    id,
    label: `site-${id}`,
    status: 'live',
    live_at: NOW,
    ended_at: null,
    now: NOW,
    ...person,
    ...fields,
  });
  return id;
}

function attempt(person: Person, at: number) {
  db.prepare(
    `INSERT INTO build_attempts (deployment_id, owner_ip_hash, owner_github_id, started_at)
     VALUES ('x', @ipHash, @githubId, @at)`,
  ).run({ ...person, at });
}

function refusal(person = me, disk = DISK, kind: Admission = 'new'): { code: ErrorCode; details?: unknown } | null {
  try {
    checkLimits(db, person, NOW, disk, kind);
    return null;
  } catch (err) {
    const e = err as { code: ErrorCode; details?: unknown };
    return { code: e.code, details: e.details };
  }
}

describe('checkLimits', () => {
  it('admits a fresh person', () => {
    expect(refusal()).toBeNull();
  });

  it('refuses while paused, before anything else', () => {
    db.prepare(`UPDATE settings SET value = '1' WHERE key = 'paused'`).run();
    for (let i = 0; i < 3; i++) add(me);
    expect(refusal()?.code).toBe('PAUSED');
  });

  it('refuses with QUEUE_FULL when free disk is under 2 GB (D16)', () => {
    expect(refusal(me, DISK_MIN_FREE_BYTES - 1)?.code).toBe('QUEUE_FULL');
  });

  it('refuses at the global cap with the next expiry', () => {
    for (let i = 0; i < GLOBAL_LIVE_CAP; i++) add({ ipHash: `p${i}`, githubId: null });
    db.prepare(`UPDATE deployments SET expires_at = ?`).run(NOW + 5000);
    expect(refusal()).toEqual({ code: 'GLOBAL_CAP', details: { nextExpiryAt: NOW + 5000 } });
  });

  it('counts queued first deploys toward the global cap (reserved slots)', () => {
    for (let i = 0; i < GLOBAL_LIVE_CAP; i++)
      add({ ipHash: `p${i}`, githubId: null }, { status: 'queued', live_at: null });
    expect(refusal()?.code).toBe('GLOBAL_CAP');
  });

  it('refuses a 4th live site and lists the live ones', () => {
    const ids = [add(me), add(me), add(me)];
    const r = refusal();
    expect(r?.code).toBe('LIVE_LIMIT');
    expect(r?.details).toEqual({
      deployments: ids.map((id) => ({ id, label: `site-${id}` })),
    });
  });

  it('counts a building first deploy as a reserved slot', () => {
    add(me);
    add(me);
    add(me, { status: 'building', live_at: null });
    expect(refusal()?.code).toBe('LIVE_LIMIT');
  });

  it("doesn't count failed, departed or scuttled sites", () => {
    add(me, { status: 'failed', live_at: null, ended_at: NOW });
    add(me, { status: 'departed', ended_at: NOW });
    add(me, { status: 'scuttled', ended_at: NOW });
    expect(refusal()).toBeNull();
  });

  it('counts the GitHub account or the IP', () => {
    const gh: Person = { ipHash: 'home', githubId: '42' };
    add({ ipHash: 'office', githubId: '42' });
    add({ ipHash: 'office', githubId: '42' });
    add({ ipHash: 'home', githubId: null });
    expect(refusal(gh)?.code).toBe('LIVE_LIMIT');
    expect(refusal({ ipHash: 'home', githubId: '7' })?.code).toBe(undefined);
  });

  it('counts the same account on two IPs as one person (live sites and attempts)', () => {
    const atHome: Person = { ipHash: 'home', githubId: '42' };
    const atWork: Person = { ipHash: 'work', githubId: '42' };
    for (let i = 0; i < 3; i++) add(atHome);
    expect(refusal(atWork)?.code).toBe('LIVE_LIMIT');
    expect(refusal({ ipHash: 'work', githubId: null })).toBeNull(); // the IP alone is someone else

    db = openDb(':memory:');
    for (let i = 0; i < 10; i++) attempt(atHome, NOW - 1000);
    expect(refusal(atWork)?.code).toBe('ATTEMPT_LIMIT');
  });

  it('counts two accounts on one IP as one person (live sites and in-flight builds)', () => {
    const alice: Person = { ipHash: 'cafe', githubId: '1' };
    const bob: Person = { ipHash: 'cafe', githubId: '2' };
    for (let i = 0; i < 3; i++) add(alice);
    expect(refusal(bob)?.code).toBe('LIVE_LIMIT');
    expect(refusal({ ipHash: 'elsewhere', githubId: '2' })).toBeNull();

    db = openDb(':memory:');
    add(alice, { status: 'building', live_at: null });
    expect(refusal(bob)?.code).toBe('BUILD_IN_FLIGHT');
  });

  it('refuses the 11th attempt in 24 h with the reset time', () => {
    const oldest = NOW - BUILD_ATTEMPT_WINDOW_MS + 90 * 60_000;
    attempt(me, oldest);
    for (let i = 0; i < 9; i++) attempt(me, NOW - 1000);
    attempt(me, NOW - BUILD_ATTEMPT_WINDOW_MS - 1); // outside the window
    const r = refusal();
    expect(r).toEqual({ code: 'ATTEMPT_LIMIT', details: { resetAt: oldest + BUILD_ATTEMPT_WINDOW_MS } });
    try {
      checkLimits(db, me, NOW, DISK);
    } catch (err) {
      expect((err as Error).message).toBe("You've used your 10 builds for today. Try again in 1 h 30 min.");
    }
  });

  it('refuses a second build while one is in flight (Q8b)', () => {
    const id = add(me, { status: 'queued', live_at: null });
    expect(refusal()).toEqual({ code: 'BUILD_IN_FLIGHT', details: { id } });
  });

  it('refuses when 5 builds are waiting', () => {
    for (let i = 0; i < 5; i++) add({ ipHash: `q${i}`, githubId: null }, { status: 'queued', live_at: null });
    expect(refusal()?.code).toBe('QUEUE_FULL');
    expect(refusal(other)?.code).toBe('QUEUE_FULL');
  });

  it('lets the demo past a full queue and 10 slots past the global cap, not past its own limits', () => {
    for (let i = 0; i < 5; i++) add({ ipHash: `q${i}`, githubId: null }, { status: 'queued', live_at: null });
    for (let i = 5; i < GLOBAL_LIVE_CAP; i++) add({ ipHash: `p${i}`, githubId: null });
    expect(refusal(me, DISK, 'demo')).toBeNull();
    for (let i = 0; i < DEMO_EXTRA_SLOTS - 1; i++) add({ ipHash: `d${i}`, githubId: null });
    expect(refusal(me, DISK, 'demo')).toBeNull();
    add({ ipHash: 'last', githubId: null });
    expect(refusal(me, DISK, 'demo')?.code).toBe('GLOBAL_CAP');
    db.prepare('DELETE FROM deployments').run();
    const id = add(me, { status: 'queued', live_at: null });
    expect(refusal(me, DISK, 'demo')).toEqual({ code: 'BUILD_IN_FLIGHT', details: { id } });
    expect(refusal(me, DISK_MIN_FREE_BYTES - 1, 'demo')?.code).toBe('QUEUE_FULL');
  });
});

describe('admit', () => {
  const row = (id: string) => ({
    id,
    label: `site-${id}`,
    sourceType: 'zip' as const,
    sourceRef: 'site.zip',
    manageTokenHash: 'h',
  });

  it('inserts the deployment queued and records an attempt', () => {
    admit(db, me, row('abcd'), NOW, DISK);
    expect(db.prepare(`SELECT status FROM deployments WHERE id = 'abcd'`).get()).toEqual({ status: 'queued' });
    expect(db.prepare(`SELECT count(*) n FROM build_attempts WHERE deployment_id = 'abcd'`).get()).toEqual({ n: 1 });
  });

  it('refuses a parallel admission in the re-check and writes nothing', () => {
    add(me);
    add(me);
    // Both requests passed the cheap check; the first commits, the second must not.
    expect(refusal()).toBeNull();
    admit(db, me, row('aaaa'), NOW, DISK);
    expect(() => admit(db, me, row('bbbb'), NOW, DISK)).toThrow(/3 sites live|build running/);
    expect(db.prepare(`SELECT count(*) n FROM deployments WHERE id = 'bbbb'`).get()).toEqual({ n: 0 });
    expect(db.prepare(`SELECT count(*) n FROM build_attempts`).get()).toEqual({ n: 1 });
  });
});

describe('formatWait', () => {
  it('rounds up to whole minutes', () => {
    expect(formatWait(1)).toBe('1 min');
    expect(formatWait(12 * 60_000)).toBe('12 min');
    expect(formatWait(60 * 60_000)).toBe('1 h');
    expect(formatWait(200 * 60_000 - 1)).toBe('3 h 20 min');
  });
});
