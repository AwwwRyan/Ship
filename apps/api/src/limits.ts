// Admission limits (SPEC 5, design doc sections 1 and 2).
import {
  BUILD_ATTEMPT_WINDOW_MS,
  BUILD_ATTEMPTS_PER_PERSON,
  DEMO_EXTRA_SLOTS,
  DISK_MIN_FREE_BYTES,
  GLOBAL_LIVE_CAP,
  LIVE_SITES_PER_PERSON,
  QUEUE_WAITING_MAX,
  type SourceType,
} from '@ship/shared';
import { getSetting, type Db } from './db.js';
import { ApiError } from './errors.js';
import type { Person } from './identity.js';

// The same person predicate everywhere: IP hash, or GitHub account when connected.
export const PERSON = `(owner_ip_hash = @ipHash OR (@githubId IS NOT NULL AND owner_github_id = @githubId))`;
// Live sites plus first deploys still queued or building (D5): every row not yet ended.
const HOLDS_SLOT = `ended_at IS NULL`;
const IN_FLIGHT = `status IN ('queued', 'fetching', 'installing', 'building', 'publishing')`;

/** "3 h 20 min" or "12 min", rounded up. */
export function formatWait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h} h`, m && `${m} min`].filter(Boolean).join(' ');
}

/**
 * Throws the first refusal, in the design doc's order. Synchronous reads only.
 * A redeploy already holds its slot: the global cap and live limit don't apply. The demo may use
 * DEMO_EXTRA_SLOTS past the global cap and skips the waiting-queue cap, so a full Ship still
 * shows a recruiter the demo; its per-person limits stay.
 */
export type Admission = 'new' | 'demo' | 'redeploy';

export function checkLimits(db: Db, person: Person, now: number, freeDiskBytes: number, kind: Admission = 'new') {
  const newSlot = kind !== 'redeploy';
  const one = <T>(sql: string, params: object = {}) =>
    db.prepare(sql).get({ ...person, ...params }) as T;

  if (getSetting(db, 'paused') === '1') throw new ApiError('PAUSED');
  if (freeDiskBytes < DISK_MIN_FREE_BYTES) throw new ApiError('QUEUE_FULL');

  const total = one<{ n: number }>(`SELECT count(*) n FROM deployments WHERE ${HOLDS_SLOT}`);
  if (newSlot && total.n >= GLOBAL_LIVE_CAP + (kind === 'demo' ? DEMO_EXTRA_SLOTS : 0)) {
    const next = one<{ at: number | null }>(
      `SELECT min(expires_at) at FROM deployments WHERE ${HOLDS_SLOT} AND live_at IS NOT NULL`,
    );
    throw new ApiError('GLOBAL_CAP', {}, { nextExpiryAt: next.at });
  }

  const mine = db
    .prepare(`SELECT id, label FROM deployments WHERE ${HOLDS_SLOT} AND ${PERSON} ORDER BY created_at`)
    .all(person) as { id: string; label: string }[];
  if (newSlot && mine.length >= LIVE_SITES_PER_PERSON)
    throw new ApiError('LIVE_LIMIT', {}, { deployments: mine });

  const since = now - BUILD_ATTEMPT_WINDOW_MS;
  const attempts = one<{ n: number; oldest: number | null }>(
    `SELECT count(*) n, min(started_at) oldest FROM build_attempts WHERE started_at > @since AND ${PERSON}`,
    { since },
  );
  if (attempts.n >= BUILD_ATTEMPTS_PER_PERSON) {
    const resetAt = attempts.oldest! + BUILD_ATTEMPT_WINDOW_MS;
    throw new ApiError('ATTEMPT_LIMIT', { time: formatWait(resetAt - now) }, { resetAt });
  }

  const running = one<{ id: string } | undefined>(
    `SELECT id FROM deployments WHERE ${IN_FLIGHT} AND ${PERSON} LIMIT 1`,
  );
  if (running) throw new ApiError('BUILD_IN_FLIGHT', {}, { id: running.id });

  const waiting = one<{ n: number }>(`SELECT count(*) n FROM deployments WHERE status = 'queued'`);
  if (kind !== 'demo' && waiting.n >= QUEUE_WAITING_MAX) throw new ApiError('QUEUE_FULL');
}

export interface NewDeployment {
  id: string;
  label: string;
  sourceType: SourceType;
  sourceRef: string;
  manageTokenHash: string;
}

/**
 * Re-checks the limits and inserts the deployment and its build attempt in one
 * transaction with no await inside (D6), so parallel admissions can't both pass.
 */
export function admit(
  db: Db,
  person: Person,
  row: NewDeployment,
  now: number,
  freeDiskBytes: number,
  kind: Exclude<Admission, 'redeploy'> = 'new',
) {
  db.transaction(() => {
    checkLimits(db, person, now, freeDiskBytes, kind);
    db.prepare(
      `INSERT INTO deployments (id, label, source_type, source_ref, status, owner_ip_hash,
         owner_github_id, manage_token_hash, created_at)
       VALUES (@id, @label, @sourceType, @sourceRef, 'queued', @ipHash, @githubId, @manageTokenHash, @now)`,
    ).run({ ...row, ...person, now });
    db.prepare(
      `INSERT INTO build_attempts (deployment_id, owner_ip_hash, owner_github_id, started_at)
       VALUES (@id, @ipHash, @githubId, @now)`,
    ).run({ id: row.id, ...person, now });
  }).immediate();
}
