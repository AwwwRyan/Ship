// M4 done-when, with real Docker builds. Run with `npm run test:sandbox` (about 12 minutes).
// Windows: needs BUILDS_DIR in the WSL2 filesystem (ARCHITECTURE 9), read from the repo's .env.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BUILD_TIMEOUT_MS, type CreateDeploymentResponse, type PublicDeployment } from '@ship/shared';
import { makeZip } from '../test/makeZip.js';
import { endDeployment } from './expire.js';
import { APP_ORIGIN, FIXTURES, fixtureEntries, multipart, testServer } from '../test/server.js';

const envFile = join(FIXTURES, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

function skipReason(): string | null {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore' });
  } catch {
    return 'docker info failed: start Docker to run the sandbox tests';
  }
  if (process.platform === 'win32' && !process.env.BUILDS_DIR?.startsWith('\\\\wsl'))
    return 'on Windows, set BUILDS_DIR to a \\\\wsl.localhost path in .env (ARCHITECTURE 9)';
  return null;
}
const reason = skipReason();
if (reason) console.warn(`Skipping sandbox integration tests: ${reason}`);

const MIN = 60_000;
let server: Awaited<ReturnType<typeof testServer>>;
let buildsDir: string;
let ip = 0;

beforeAll(async () => {
  if (reason) return;
  // A sibling of the dev BUILDS_DIR, never inside it: a dev server's boot empties that folder.
  const base = process.env.BUILDS_DIR ? `${process.env.BUILDS_DIR}-test` : tmpdir();
  buildsDir = join(base, `it-${Date.now()}`);
  mkdirSync(buildsDir, { recursive: true });
  server = await testServer({
    buildsDir,
    buildUid: Number(process.env.BUILD_UID ?? 10001),
    buildGid: Number(process.env.BUILD_GID ?? 10001),
  });
});
afterAll(async () => {
  if (reason) return;
  await server.close();
  rmSync(buildsDir, { recursive: true, force: true });
});

async function ship(fixture: string, patchBuild?: string) {
  const entries = fixtureEntries(fixture).map((e) => {
    if (!patchBuild || e.name !== `${fixture}/package.json`) return e;
    const pkg = JSON.parse(String(e.data)) as { scripts: Record<string, string> };
    pkg.scripts.build = pkg.scripts[patchBuild]!;
    return { ...e, data: Buffer.from(JSON.stringify(pkg)) };
  });
  const body = multipart([
    { name: 'name', value: `${fixture}-test` },
    { name: 'file', filename: `${fixture}.zip`, data: makeZip(entries) },
  ]);
  const res = await server.app.inject({
    method: 'POST',
    url: '/api/deployments/upload',
    remoteAddress: `10.9.0.${++ip}`,
    payload: body.payload,
    headers: { ...body.headers, origin: APP_ORIGIN },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<CreateDeploymentResponse>().id;
}

const get = (id: string) =>
  server.app.inject({ method: 'GET', url: `/api/deployments/${id}`, remoteAddress: '10.9.1.1' }).then((r) => r.json<PublicDeployment>());

/** Waits until the run is over, cleanup included; `during` runs every 2 s meanwhile. */
async function settle(id: string, during?: () => Promise<void>) {
  for (;;) {
    const d = await get(id);
    if (!['queued', 'fetching', 'installing', 'building', 'publishing'].includes(d.status) && server.app.ship.queue.running !== id)
      return d;
    await during?.();
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function noLeftovers(id: string) {
  expect(execFileSync('docker', ['ps', '-aq', '--filter', `name=ship-build-${id}`]).toString().trim()).toBe('');
  expect(readdirSync(buildsDir)).toEqual([]);
  // Dependencies only ever exist inside a build's mounted folder, which is gone now.
  for (const dir of [server.config.sitesDir, FIXTURES])
    expect(readdirSync(dir, { recursive: true }).some((p) => String(p).split(/[\\/]/).includes('node_modules'))).toBe(false);
}

describe.skipIf(!!reason)('build sandbox (M4 done-when)', () => {
  it.each(['vite-react', 'cra'])('%s builds and goes live', async (fixture) => {
    const id = await ship(fixture);
    const d = await settle(id);
    expect(d.status, JSON.stringify(d.error)).toBe('live');
    const page = await server.app.inject({ method: 'GET', url: '/', headers: { host: `${d.label}.ship.localhost:3001` } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(`data-ship="${id}"`);
    noLeftovers(id);
  }, 6 * MIN);

  it('nextjs is refused with UNSUPPORTED_NEXT', async () => {
    const id = await ship('nextjs');
    expect((await settle(id)).error?.code).toBe('UNSUPPORTED_NEXT');
    noLeftovers(id);
  }, MIN);

  it('no-lockfile is refused with LOCKFILE_MISSING before any container runs', async () => {
    const id = await ship('no-lockfile');
    const d = await settle(id);
    expect(d.error?.code).toBe('LOCKFILE_MISSING');
    expect(d.status).toBe('failed');
    noLeftovers(id);
  }, MIN);

  it('npmrc: the .npmrc (dead registry and proxy) is removed, so the install still works', async () => {
    const id = await ship('npmrc');
    const d = await settle(id);
    expect(d.status, JSON.stringify(d.error)).toBe('live');
    const lines = server.app.ship.db.prepare('SELECT line FROM build_logs WHERE deployment_id = ?').all(id) as { line: string }[];
    expect(lines.map((l) => l.line)).toContain('Removed .npmrc: Ship installs from the npm registry only');
    noLeftovers(id);
  }, 6 * MIN);

  it('infinite-loop hits the 5-minute deadline and leaves no container', async () => {
    const start = Date.now();
    const id = await ship('infinite-loop');
    const d = await settle(id);
    expect(d.error?.code).toBe('TIMEOUT');
    expect(Date.now() - start).toBeLessThan(BUILD_TIMEOUT_MS + 30_000);
    noLeftovers(id);
  }, 7 * MIN);

  it('a scuttle stops a running build at once, not at the deadline', async () => {
    const id = await ship('infinite-loop');
    while ((await get(id)).status !== 'building') await new Promise((r) => setTimeout(r, 1000));
    const start = Date.now();
    expect(await endDeployment(server.app.ship, id, 'scuttled')).toBe(true);
    const d = await settle(id);
    expect(d.status).toBe('scuttled');
    expect(Date.now() - start).toBeLessThan(60_000);
    noLeftovers(id);
  }, 7 * MIN);

  it('fork-bomb is contained: it fails, and the API keeps answering', async () => {
    const id = await ship('fork-bomb');
    let slowest = 0;
    const d = await settle(id, async () => {
      const t = Date.now();
      const res = await server.app.inject({ method: 'GET', url: '/api/status', remoteAddress: '10.9.1.2' });
      expect(res.statusCode).toBe(200);
      slowest = Math.max(slowest, Date.now() - t);
    });
    expect(d.status).toBe('failed');
    expect(['BUILD_FAILED', 'TIMEOUT']).toContain(d.error?.code);
    expect(slowest).toBeLessThan(2000);
    noLeftovers(id);
  }, 7 * MIN);

  it('huge-output: 300 files → OUTPUT_TOO_MANY; one 25 MB file → OUTPUT_TOO_LARGE', async () => {
    const many = await ship('huge-output');
    expect((await settle(many)).error?.code).toBe('OUTPUT_TOO_MANY');
    noLeftovers(many);
    const large = await ship('huge-output', 'build:large');
    expect((await settle(large)).error?.code).toBe('OUTPUT_TOO_LARGE');
    noLeftovers(large);
  }, 6 * MIN);
});
