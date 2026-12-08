import { mkdirSync } from 'node:fs';
import Fastify, { type FastifyRequest } from 'fastify';
import { loadConfig, type Config } from './config.js';
import { statsRoutes } from './routes/stats.js';

export function buildServer(config: Config, logger = true) {
  const app = Fastify({
    // Method and URL only: raw client IPs never reach the logs (D10).
    logger: logger && {
      serializers: {
        req: (req: FastifyRequest) => ({ method: req.method, url: req.url }),
      },
    },
    trustProxy: config.production ? '127.0.0.1' : false,
  });
  app.register(statsRoutes);
  return app;
}

if (import.meta.main) {
  const config = loadConfig();
  if (!config.production) {
    for (const dir of [config.dataDir, config.sitesDir, config.buildsDir]) {
      mkdirSync(dir, { recursive: true });
    }
  }
  const app = buildServer(config);
  await app.listen({ port: config.port, host: config.host });
}
