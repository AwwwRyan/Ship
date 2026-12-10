import { defineConfig } from 'vitest/config';

const exclude = ['**/e2e/**', '**/node_modules/**', '**/dist/**'];

export default defineConfig({
  test: {
    projects: [
      ...[
        ['shared', 'packages/shared'],
        ['api', 'apps/api'],
        ['web', 'apps/web'],
      ].map(([name, root]) => ({
        // Hooks start servers; a cold HDD can take seconds to load Fastify's modules.
        test: { name, root, environment: 'node', exclude: [...exclude, '**/*.integration.test.ts'], hookTimeout: 60_000 },
      })),
      // Real Docker builds, about 12 minutes: `npm run test:sandbox`, not part of `npm test`.
      {
        test: {
          name: 'sandbox',
          root: 'apps/api',
          environment: 'node',
          include: ['**/*.integration.test.ts'],
          exclude,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
