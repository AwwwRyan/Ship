// Admin API (SPEC 11, design doc section 11): curl only, `Authorization: Bearer <ADMIN_TOKEN>`.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PublicDeployment } from '@ship/shared';
import { endDeployment } from '../pipeline/expire.js';
import type { Ship } from '../server.js';
import { findRow, toPublic, type DeploymentRow } from './deployments.js';

const digest = (text: string) => createHash('sha256').update(text).digest();

export async function adminRoutes(app: FastifyInstance, { ship }: { ship: Ship }) {
  // Without ADMIN_TOKEN the routes don't exist: 404, like any unknown path.
  if (!ship.config.adminToken) return;
  const expected = digest(ship.config.adminToken);
  const { db } = ship;
  // SHA-256 first, so timingSafeEqual compares equal lengths whatever was sent.
  app.addHook('onRequest', async (req, reply) => {
    const auth = req.headers.authorization;
    if (!auth?.startsWith('Bearer ') || !timingSafeEqual(digest(auth.slice(7)), expected))
      return reply.code(401).send({ statusCode: 401, message: 'Unauthorized' });
  });

  const setPaused = (paused: boolean) => {
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'paused'`).run(paused ? '1' : '0');
    // Pause: the running build finishes, queued ones wait. Resume: start the next one.
    if (!paused) ship.queue.pump();
    ship.logbus.changed();
    return { paused };
  };
  app.post('/api/admin/pause', async () => setPaused(true));
  app.post('/api/admin/resume', async () => setPaused(false));

  // Every deployment still on record, newest first.
  app.get('/api/admin/deployments', async (): Promise<PublicDeployment[]> =>
    (db.prepare('SELECT * FROM deployments ORDER BY created_at DESC').all() as DeploymentRow[]).map((r) => toPublic(ship, r)),
  );

  // Scuttle any deployment; one already ended is returned unchanged.
  app.delete<{ Params: { id: string } }>('/api/admin/deployments/:id', async (req): Promise<PublicDeployment> => {
    const row = findRow(ship, req.params.id);
    await endDeployment(ship, row.id, 'scuttled');
    return toPublic(ship, findRow(ship, row.id));
  });
}
