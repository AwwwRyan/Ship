// End-to-end tests (M5): the real dev stack (API + Vite + Docker builds) on its own data folders,
// so a run never touches the dev database, sites or limits.
import { defineConfig } from '@playwright/test';

try {
  process.loadEnvFile('.env'); // BUILDS_DIR in WSL2 and BUILD_UID/GID, as `npm run dev` uses
} catch {
  // no .env: dev defaults
}
// Workers load this file again; the env var keeps one run folder for the whole run.
process.env.SHIP_E2E_RUN ??= String(Date.now());
const run = `.data/e2e/${process.env.SHIP_E2E_RUN}`;

export default defineConfig({
  testDir: 'apps/web/e2e',
  // One shared server and per-person limits: tests run in order, one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 8 * 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5173',
    browserName: 'chromium',
    viewport: { width: 1280, height: 900 },
  },
  // Same tests in both; only `screenshots` (npm run screenshots) writes docs/screenshots/.
  projects: [{ name: 'e2e' }, { name: 'screenshots' }],
  webServer: {
    command: 'node scripts/dev.mjs',
    // Through Vite's proxy, so it waits for the API as well (it answers 500 until 3001 listens).
    url: 'http://localhost:5173/api/status',
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'ignore',
    env: {
      DATA_DIR: `${run}/data`,
      SITES_DIR: `${run}/sites`,
      // The API's boot empties BUILDS_DIR, so e2e builds get a sibling of the dev one.
      BUILDS_DIR: `${process.env.BUILDS_DIR ?? '.data/builds'}-e2e`,
      DEV_SERVE_SITES: 'true',
      // A real departure in seconds, not up to 5 minutes (M8).
      EXPIRY_INTERVAL_MS: '5000',
    },
  },
});
