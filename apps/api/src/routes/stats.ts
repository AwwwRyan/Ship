import type { FastifyInstance } from 'fastify';
import {
  BUILD_ATTEMPT_WINDOW_MS,
  BUILD_ATTEMPTS_PER_PERSON,
  ENDED_KEPT_MS,
  GLOBAL_LIVE_CAP,
  LIVE_SITES_PER_PERSON,
  type MeResponse,
  type StatusResponse,
} from '@ship/shared';
import { getSetting } from '../db.js';
import { PERSON } from '../limits.js';
import type { Ship } from '../server.js';
import { readSession } from './auth.js';
import { toPublic, type DeploymentRow } from './deployments.js';

export async function statsRoutes(app: FastifyInstance, { ship }: { ship: Ship }) {
  const { db } = ship;

  app.get('/api/status', async (): Promise<StatusResponse> => {
    const live = db
      .prepare('SELECT count(*) n FROM deployments WHERE live_at IS NOT NULL AND ended_at IS NULL')
      .get() as { n: number };
    return {
      paused: getSetting(db, 'paused') === '1',
      queueLength: ship.queue.length,
      liveCount: live.n,
      liveCap: GLOBAL_LIVE_CAP,
      totalShipped: Number(getSetting(db, 'total_shipped')),
      serverNow: Date.now(),
    };
  });

  // The person's limits and deployments (Q7).
  app.get('/api/me', async (req): Promise<MeResponse> => {
    const person = ship.person(req);
    const user = readSession(ship.config, req);
    const now = Date.now();
    const rows = db
      .prepare(
        `SELECT * FROM deployments WHERE ${PERSON} AND (ended_at IS NULL OR ended_at > @since) ORDER BY created_at DESC`,
      )
      .all({ ...person, since: now - ENDED_KEPT_MS }) as DeploymentRow[];
    const attempts = db
      .prepare(`SELECT count(*) n, min(started_at) oldest FROM build_attempts WHERE started_at > @since AND ${PERSON}`)
      .get({ ...person, since: now - BUILD_ATTEMPT_WINDOW_MS }) as { n: number; oldest: number | null };
    return {
      identity: user ? { type: 'github', login: user.login } : { type: 'anonymous' },
      liveCount: rows.filter((r) => r.ended_at === null).length,
      liveLimit: LIVE_SITES_PER_PERSON,
      attemptsLeft: Math.max(0, BUILD_ATTEMPTS_PER_PERSON - attempts.n),
      attemptsResetAt: attempts.oldest === null ? null : attempts.oldest + BUILD_ATTEMPT_WINDOW_MS,
      deployments: rows.map((r) => toPublic(ship, r)),
      serverNow: now,
    };
  });
}
