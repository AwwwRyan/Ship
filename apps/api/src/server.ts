import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync, statfsSync } from 'node:fs';
import Fastify, { type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { BUILD_MEMORY_WAIT_MAX_MS } from '@ship/shared';
import { loadConfig, type Config } from './config.js';
import { openDb, getSetting } from './db.js';
import { devSites } from './devSites.js';
import { ApiError } from './errors.js';
import { GitHub } from './github.js';
import { hashIp, type Person } from './identity.js';
import { LogBus } from './logbus.js';
import { boot } from './pipeline/expire.js';
import { runDeployment, type RunContext } from './pipeline/run.js';
import { memAvailableMb, Queue } from './queue.js';
import { authRoutes, readSession } from './routes/auth.js';
import { deploymentRoutes } from './routes/deployments.js';
import { eventRoutes } from './routes/events.js';
import { statsRoutes } from './routes/stats.js';

export interface Ship extends RunContext {
  queue: Queue;
  person: (req: FastifyRequest) => Person;
  freeDisk: () => number;
}

declare module 'fastify' {
  interface FastifyInstance {
    ship: Ship;
  }
}

export interface ServerOptions {
  logger?: boolean;
  /** Boot removes leftover `ship-build-*` containers (default true). Tests turn it off so
   * starting a test server never kills a build another test is running. */
  bootContainers?: boolean;
  /** Free bytes where builds are written; tests replace it. */
  freeDisk?: () => number;
}

const digest = (text: string) => createHash('sha256').update(text).digest();

export function buildServer(config: Config, opts: ServerOptions = {}) {
  const app = Fastify({
    // Method and URL only: raw client IPs never reach the logs (D10).
    logger: (opts.logger ?? true) && {
      serializers: {
        req: (req: FastifyRequest) => ({ method: req.method, url: req.url }),
      },
    },
    trustProxy: config.production ? '127.0.0.1' : false,
  });

  for (const dir of [config.sitesDir, config.buildsDir]) mkdirSync(dir, { recursive: true });
  const db = openDb(config.dataDir);
  const sitePort = config.production ? '' : `:${config.port}`;
  const scheme = config.production ? 'https' : 'http';

  const ship: Ship = {
    config,
    db,
    logbus: new LogBus(db),
    log: app.log,
    github: new GitHub(config.githubToken, app.log),
    siteUrl: (label) => `${scheme}://${label}.${config.sitesDomain}${sitePort}`,
    // Limits count the IP hash or the connected GitHub account (SPEC 5).
    person: (req) => ({ ipHash: hashIp(config.ipHashSecret, req.ip), githubId: readSession(config, req)?.id ?? null }),
    freeDisk:
      opts.freeDisk ??
      (() => {
        const s = statfsSync(config.buildsDir);
        return s.bavail * s.bsize;
      }),
    queue: undefined as unknown as Queue, // set just below; the queue's run needs `ship`
  };
  const minMb = config.buildMinAvailableMb;
  ship.queue = new Queue({
    run: (id, lowMemory) => runDeployment(ship, id, lowMemory),
    isPaused: () => getSetting(db, 'paused') === '1',
    // D19: Linux only; elsewhere there is no /proc/meminfo and builds never wait.
    memoryOk:
      process.platform === 'linux' && minMb
        ? () => (memAvailableMb() ?? Infinity) >= minMb
        : undefined,
    memoryMaxWaitMs: BUILD_MEMORY_WAIT_MAX_MS,
    onChange: () => ship.logbus.changed(),
  });

  app.decorate('ship', ship);
  if (config.devServeSites) devSites(app, config);

  // Origin rule (D1): deployed sites are same-site with the app, so SameSite alone isn't enough.
  const adminDigest = config.adminToken ? digest(config.adminToken) : null;
  const isAdmin = (req: FastifyRequest) => {
    const auth = req.headers.authorization;
    return !!adminDigest && !!auth?.startsWith('Bearer ') && timingSafeEqual(digest(auth.slice(7)), adminDigest);
  };
  app.addHook('onRequest', async (req) => {
    if (req.method === 'GET' || req.method === 'HEAD' || isAdmin(req)) return;
    if (req.headers.origin !== config.appOrigin) throw new ApiError('BAD_ORIGIN');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) return reply.code(err.statusCode).send(err.body());
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error({ err }, 'request failed');
    return reply.code(status).send({ statusCode: status, message: status < 500 ? (err as Error).message : 'Internal Server Error' });
  });

  app.register(rateLimit, {
    max: 60,
    timeWindow: 60_000,
    errorResponseBuilder: () => new ApiError('RATE_LIMITED'),
  });
  // Oversize uploads are read to the end and then refused on `file.truncated` (ZIP_TOO_LARGE).
  app.register(multipart, { throwFileSizeLimit: false });
  app.register(cookie, { secret: config.sessionSecret });
  app.register(authRoutes, { ship });
  app.register(statsRoutes, { ship });
  app.register(deploymentRoutes, { ship });
  app.register(eventRoutes, { ship });

  // Runs before the server accepts requests (listen) or before the first inject.
  const sandbox = opts.bootContainers === false ? undefined : { uid: config.buildUid, gid: config.buildGid };
  app.addHook('onReady', () => boot(db, config.sitesDir, config.buildsDir, Date.now(), sandbox, app.log));
  app.addHook('onClose', () => {
    ship.queue.stop();
    db.close();
  });
  return app;
}

if (import.meta.main) {
  const config = loadConfig();
  const app = buildServer(config);
  await app.listen({ port: config.port, host: config.host });
}
