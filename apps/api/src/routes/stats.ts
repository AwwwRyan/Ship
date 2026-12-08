import type { FastifyInstance } from 'fastify';
import { GLOBAL_LIVE_CAP, type StatusResponse } from '@ship/shared';

// shortcut: fixed zeros until M3/M8 wire the database and queue.
export async function statsRoutes(app: FastifyInstance) {
  app.get('/api/status', async (): Promise<StatusResponse> => ({
    paused: false,
    queueLength: 0,
    liveCount: 0,
    liveCap: GLOBAL_LIVE_CAP,
    totalShipped: 0,
    serverNow: Date.now(),
  }));
}
