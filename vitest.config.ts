import { defineConfig } from 'vitest/config';

const exclude = ['**/e2e/**', '**/node_modules/**', '**/dist/**'];

export default defineConfig({
  test: {
    projects: [
      ['shared', 'packages/shared'],
      ['api', 'apps/api'],
      ['web', 'apps/web'],
    ].map(([name, root]) => ({
      // Hooks start servers; a cold HDD can take seconds to load Fastify's modules.
      test: { name, root, environment: 'node', exclude, hookTimeout: 60_000 },
    })),
  },
});
