import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GLOBAL_LIVE_CAP } from '@ship/shared';
import { loadConfig } from './config.js';
import { testServer } from './test/server.js';

describe('GET /api/status', () => {
  // ready() runs in beforeAll (testServer): on a cold disk, Fastify's lazy module loading
  // inside a test once took longer than the 5 s test timeout.
  let server: Awaited<ReturnType<typeof testServer>>;
  beforeAll(async () => {
    server = await testServer();
  });
  afterAll(() => server.close());

  it('answers with the status shape', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/status' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      paused: false,
      queueLength: 0,
      liveCount: 0,
      liveCap: GLOBAL_LIVE_CAP,
      totalShipped: 0,
    });
  });

  it('rate-limits one IPv6 /64 as one client', async () => {
    const hit = (host: number) =>
      server.app.inject({ method: 'GET', url: '/api/status', remoteAddress: `2001:db8:1:2::${host.toString(16)}` });
    for (let i = 1; i <= 60; i++) expect((await hit(i)).statusCode).toBe(200);
    expect((await hit(61)).statusCode).toBe(429);
    const other = await server.app.inject({ method: 'GET', url: '/api/status', remoteAddress: '2001:db8:1:3::1' });
    expect(other.statusCode).toBe(200);
  });
});

describe('loadConfig', () => {
  it('uses dev defaults outside production', () => {
    const config = loadConfig({});
    expect(config.production).toBe(false);
    expect(config.sitesDomain).toBe('ship.localhost');
    expect(config.devServeSites).toBe(true);
  });

  it('names every missing required var in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', BASE_DOMAIN: 'x' }),
    ).toThrow(
      /DATA_DIR, SITES_DIR, BUILDS_DIR, BUILD_MIN_AVAILABLE_MB, APP_ORIGIN/,
    );
  });

  it('refuses DEV_SERVE_SITES in production', () => {
    const env = {
      NODE_ENV: 'production',
      DATA_DIR: '/d',
      SITES_DIR: '/s',
      BUILDS_DIR: '/b',
      BASE_DOMAIN: 'ship.example.dev',
      BUILD_MIN_AVAILABLE_MB: '600',
      APP_ORIGIN: 'https://ship.example.dev',
      IP_HASH_SECRET: 'a'.repeat(32),
      SESSION_SECRET: 'b'.repeat(32),
      ADMIN_TOKEN: 'c'.repeat(32),
      GITHUB_TOKEN: 'd',
    };
    expect(loadConfig(env).sitesDomain).toBe('ship.example.dev');
    expect(() => loadConfig({ ...env, DEV_SERVE_SITES: 'true' })).toThrow(
      'DEV_SERVE_SITES',
    );
    expect(() => loadConfig({ ...env, SESSION_SECRET: 'short', ADMIN_TOKEN: 'x'.repeat(31) })).toThrow(
      'Secrets need 32+ characters: SESSION_SECRET, ADMIN_TOKEN',
    );
  });
});
