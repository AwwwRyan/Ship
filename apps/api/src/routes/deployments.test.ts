import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateDeploymentResponse, ErrorBody, PublicDeployment, StatusResponse, MeResponse } from '@ship/shared';
import { runDeployment } from '../pipeline/run.js';
import { Queue } from '../queue.js';
import { makeTarball, type TarEntry } from '../test/makeTarball.js';
import { makeZip, type ZipEntry } from '../test/makeZip.js';
import { APP_ORIGIN, fixtureEntries, multipart, testServer } from '../test/server.js';

let server: Awaited<ReturnType<typeof testServer>>;
let ipCount = 0;
const freshIp = () => `10.0.${Math.floor(++ipCount / 250)}.${ipCount % 250}`;

beforeAll(async () => {
  server = await testServer({ adminToken: 'admin-secret' });
});
afterAll(() => server.close());

const staticZip = () => makeZip(fixtureEntries('static'));

function upload(zip: Buffer, opts: { name?: string; ip?: string; headers?: Record<string, string> } = {}) {
  const body = multipart([
    { name: 'name', value: opts.name ?? 'static-fixture' },
    { name: 'file', filename: 'static.zip', data: zip },
  ]);
  return server.app.inject({
    method: 'POST',
    url: '/api/deployments/upload',
    remoteAddress: opts.ip ?? freshIp(),
    payload: body.payload,
    headers: { ...body.headers, origin: APP_ORIGIN, ...opts.headers },
  });
}

const get = <T>(url: string, ip?: string) =>
  server.app.inject({ method: 'GET', url, remoteAddress: ip ?? freshIp() }).then((r) => r.json() as T);

async function settle(id: string): Promise<PublicDeployment> {
  for (let i = 0; i < 500; i++) {
    const d = await get<PublicDeployment>(`/api/deployments/${id}`);
    // Status goes live before the run's cleanup ends; wait for the queue to let go of the job too.
    const busy = ['queued', 'fetching', 'publishing'].includes(d.status) || server.app.ship.queue.running === id;
    if (!busy) return d;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`deployment ${id} never settled`);
}

async function shipStatic(ip = freshIp()) {
  const res = await upload(staticZip(), { ip });
  expect(res.statusCode, res.body).toBe(201);
  const created = res.json<CreateDeploymentResponse>();
  return { created, deployment: await settle(created.id), ip };
}

const site = (label: string, path = '/') =>
  server.app.inject({ method: 'GET', url: path, headers: { host: `${label}.ship.localhost:3001` } });

const buildsEmpty = () => expect(readdirSync(server.config.buildsDir)).toEqual([]);
const errorOf = (res: { json: () => unknown }) => (res.json() as ErrorBody).error;

describe('static zip deploy (M3 done-when)', () => {
  it('goes live at its .ship.localhost URL with the badge and sandbox headers', async () => {
    const { created, deployment } = await shipStatic();
    expect(created).toMatchObject({ status: 'queued', label: expect.stringMatching(/^static-fixture-[a-z2-9]{4}$/) });
    expect(created.manageToken).toMatch(/^[\w-]{43}$/);
    expect(deployment).toMatchObject({
      status: 'live',
      framework: 'static',
      origin: 'static.zip',
      url: `http://${created.label}.ship.localhost:3001`,
      error: null,
    });
    expect(deployment.expiresAt! - deployment.liveAt!).toBe(24 * 60 * 60 * 1000);

    const page = await site(created.label);
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(page.headers['content-security-policy']).toBe('sandbox allow-scripts allow-popups');
    expect(page.headers['access-control-allow-origin']).toBe('*');
    expect(page.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(page.body).toContain(
      `<script src="${APP_ORIGIN}/badge.js" data-ship="${created.id}" data-expires="${deployment.expiresAt}" defer></script></body>`,
    );

    const css = await site(created.label, '/style.css');
    expect(css.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(css.body).toContain('max-width: 40rem');

    // README.md and .gitignore were skipped (Q3); the path falls back to index.html like Caddy's try_files.
    expect(readdirSync(join(server.config.sitesDir, created.label)).sort()).toEqual(['index.html', 'style.css']);
    expect((await site(created.label, '/README.md')).body).toContain('<h1>Static fixture</h1>');
    buildsEmpty();

    const status = await get<StatusResponse>('/api/status');
    expect(status.totalShipped).toBeGreaterThanOrEqual(1);
  });

  it('refuses the 4th live site and links to the 3 live ones', async () => {
    const ip = freshIp();
    const live = [];
    for (let i = 0; i < 3; i++) live.push((await shipStatic(ip)).created);
    const res = await upload(staticZip(), { ip });
    expect(res.statusCode).toBe(429);
    expect(errorOf(res)).toEqual({
      code: 'LIVE_LIMIT',
      message: 'You have 3 sites live. Scuttle one or wait for one to depart.',
      details: { deployments: live.map(({ id, label }) => ({ id, label })) },
    });
    buildsEmpty();

    const me = await get<MeResponse>('/api/me', ip);
    expect(me.liveCount).toBe(3);
    expect(me.attemptsLeft).toBe(7);
    expect(me.deployments.map((d) => d.id).sort()).toEqual(live.map((d) => d.id).sort());
  });

  it('refuses a second build while the first is in flight', async () => {
    const ip = freshIp();
    const first = await upload(staticZip(), { ip });
    const second = await upload(staticZip(), { ip });
    expect(errorOf(second)).toMatchObject({ code: 'BUILD_IN_FLIGHT', details: { id: first.json<CreateDeploymentResponse>().id } });
    await settle(first.json<CreateDeploymentResponse>().id);
  });

  it('fails a zip with no index.html as UNSUPPORTED, using no live slot', async () => {
    const res = await upload(makeZip([{ name: 'readme.txt', data: 'hi' }]));
    const d = await settle(res.json<CreateDeploymentResponse>().id);
    expect(d).toMatchObject({ status: 'failed', error: { code: 'UNSUPPORTED', step: 'detect' } });
    expect(d.endedAt).not.toBeNull();
    buildsEmpty();
  });

  it('records a refused Next.js app as framework next, for its Cargo field', async () => {
    const res = await upload(makeZip(fixtureEntries('nextjs')), { name: 'nextjs-fixture' });
    const d = await settle(res.json<CreateDeploymentResponse>().id);
    expect(d).toMatchObject({ status: 'failed', framework: 'next', error: { code: 'UNSUPPORTED_NEXT', step: 'detect' } });
  });

  it('fails with LOW_MEMORY when the memory wait runs out (D19), freeing the in-flight slot', async () => {
    const ship = server.app.ship;
    const real = ship.queue;
    ship.queue = new Queue({
      run: (id, lowMemory) => runDeployment(ship, id, lowMemory),
      isPaused: () => false,
      memoryOk: () => false,
      memoryMaxWaitMs: 0,
    });
    try {
      const ip = freshIp();
      const res = await upload(staticZip(), { ip });
      const d = await settle(res.json<CreateDeploymentResponse>().id);
      expect(d).toMatchObject({ status: 'failed', error: { code: 'LOW_MEMORY' } });
      buildsEmpty();
      const again = await upload(staticZip(), { ip });
      expect(again.statusCode, again.body).toBe(201);
      await settle(again.json<CreateDeploymentResponse>().id);
    } finally {
      ship.queue = real;
    }
  });
});

describe('bad zips are refused safely at upload', () => {
  const cases: [string, ZipEntry[] | Buffer, number, string][] = [
    ['zip-slip', [{ name: '../../evil.html', data: 'x' }], 422, 'ZIP_INVALID'],
    ['absolute path', [{ name: '/tmp/evil.html', data: 'x' }], 422, 'ZIP_INVALID'],
    ['symlink', [{ name: 'index.html', data: '/etc/passwd', mode: 0o120777 }], 422, 'ZIP_INVALID'],
    ['node_modules', [{ name: 'index.html', data: 'x' }, { name: 'node_modules/a.js', data: 'x' }], 422, 'NODE_MODULES'],
    ['501 files', Array.from({ length: 501 }, (_, i) => ({ name: `${i}.html`, data: 'x' })), 422, 'TOO_MANY_FILES'],
    ['51 MB unpacked', [{ name: 'big.mp4', data: 'x', declaredSize: 51 * 1024 * 1024 }], 422, 'ZIP_INVALID'],
    ['not a zip', Buffer.from('MZ not a zip at all'), 422, 'ZIP_INVALID'],
  ];

  for (const [title, entries, status, code] of cases) {
    it(`${title} → ${code}, no row, no folder`, async () => {
      const before = (await get<StatusResponse>('/api/status')).queueLength;
      const res = await upload(Buffer.isBuffer(entries) ? entries : makeZip(entries));
      expect(res.statusCode).toBe(status);
      expect(errorOf(res).code).toBe(code);
      expect((await get<StatusResponse>('/api/status')).queueLength).toBe(before);
      buildsEmpty();
      expect(existsSync(join(dirname(server.config.sitesDir), 'evil.html'))).toBe(false);
    });
  }

  it('11 MB → ZIP_TOO_LARGE (413) and the partial upload is deleted', async () => {
    const big = makeZip([{ name: 'index.html', data: Buffer.alloc(11 * 1024 * 1024, 1), store: true }]);
    const res = await upload(big);
    expect(res.statusCode).toBe(413);
    expect(errorOf(res)).toEqual({ code: 'ZIP_TOO_LARGE', message: 'Zips can be up to 10 MB.' });
    buildsEmpty();
  });

  it('file before name → ZIP_INVALID', async () => {
    const body = multipart([
      { name: 'file', filename: 'a.zip', data: staticZip() },
      { name: 'name', value: 'static-fixture' },
    ]);
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/deployments/upload',
      remoteAddress: freshIp(),
      ...body,
      headers: { ...body.headers, origin: APP_ORIGIN },
    });
    expect(errorOf(res).code).toBe('ZIP_INVALID');
    buildsEmpty();
  });

  it('a second file → ZIP_INVALID', async () => {
    const body = multipart([
      { name: 'name', value: 'static-fixture' },
      { name: 'file', filename: 'a.zip', data: staticZip() },
      { name: 'file', filename: 'b.zip', data: staticZip() },
    ]);
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/deployments/upload',
      remoteAddress: freshIp(),
      ...body,
      headers: { ...body.headers, origin: APP_ORIGIN },
    });
    expect(errorOf(res).code).toBe('ZIP_INVALID');
    buildsEmpty();
  });

  it('a JSON body → ZIP_INVALID', async () => {
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/deployments/upload',
      remoteAddress: freshIp(),
      headers: { origin: APP_ORIGIN },
      payload: { file: 'x' },
    });
    expect(errorOf(res).code).toBe('ZIP_INVALID');
  });

  it('reserved and brand names → NAME_NOT_ALLOWED', async () => {
    for (const name of ['admin', 'PayPal Login', 'my-g00gle', 'secure-bank']) {
      const res = await upload(staticZip(), { name });
      if (name === 'my-g00gle') {
        // Look-alike digits are not chased (design doc section 6).
        expect(res.statusCode).toBe(201);
        await settle(res.json<CreateDeploymentResponse>().id);
        continue;
      }
      expect(res.statusCode).toBe(422);
      expect(errorOf(res)).toEqual({ code: 'NAME_NOT_ALLOWED', message: "That name isn't allowed. Try another." });
    }
    buildsEmpty();
  });
});

describe('admission limits through the API', () => {
  it('refuses while paused (503)', async () => {
    server.app.ship.db.prepare(`UPDATE settings SET value = '1' WHERE key = 'paused'`).run();
    try {
      const res = await upload(staticZip());
      expect(res.statusCode).toBe(503);
      expect(errorOf(res).code).toBe('PAUSED');
    } finally {
      server.app.ship.db.prepare(`UPDATE settings SET value = '0' WHERE key = 'paused'`).run();
    }
  });

  it('refuses with QUEUE_FULL when free disk is low', async () => {
    const low = await testServer({}, { freeDisk: () => 1024 });
    try {
      const body = multipart([{ name: 'name', value: 'x' }]);
      const res = await low.app.inject({ method: 'POST', url: '/api/deployments/upload', ...body, headers: { ...body.headers, origin: APP_ORIGIN } });
      expect(res.statusCode).toBe(503);
      expect(errorOf(res).code).toBe('QUEUE_FULL');
    } finally {
      await low.close();
    }
  });
});

describe('request security', () => {
  const post = (headers: Record<string, string>) =>
    server.app.inject({ method: 'POST', url: '/api/deployments/upload', remoteAddress: freshIp(), headers, payload: {} });

  it('refuses a different Origin', async () => {
    const res = await post({ origin: 'http://evil-site.ship.localhost:3001' });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res)).toEqual({ code: 'BAD_ORIGIN', message: 'Ship only accepts this from its own page.' });
  });

  it('refuses a null Origin (a sandboxed deployed page)', async () => {
    expect(errorOf(await post({ origin: 'null' })).code).toBe('BAD_ORIGIN');
  });

  it('refuses a missing Origin', async () => {
    expect(errorOf(await post({})).code).toBe('BAD_ORIGIN');
  });

  it('exempts only admin routes, which ask for the bearer token themselves', async () => {
    // The admin token opens nothing outside /api/admin/.
    expect(errorOf(await post({ authorization: 'Bearer admin-secret' })).code).toBe('BAD_ORIGIN');
    const pause = (authorization: string) =>
      server.app.inject({ method: 'POST', url: '/api/admin/pause', remoteAddress: freshIp(), headers: { authorization } });
    expect((await pause('Bearer wrong')).statusCode).toBe(401);
  });

  it('rate limits uploads to 10 a minute per IP', async () => {
    const ip = freshIp();
    const codes = [];
    for (let i = 0; i < 11; i++) {
      const res = await server.app.inject({ method: 'POST', url: '/api/deployments/upload', remoteAddress: ip, headers: { origin: APP_ORIGIN }, payload: {} });
      codes.push(res.statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 422)).toBe(true);
    expect(codes[10]).toBe(429);
  });

  it('rate limits the whole API to 60 a minute per IP', async () => {
    const ip = freshIp();
    let last;
    for (let i = 0; i < 61; i++) last = await server.app.inject({ method: 'GET', url: '/api/status', remoteAddress: ip });
    expect(last!.statusCode).toBe(429);
    expect(errorOf(last!)).toEqual({ code: 'RATE_LIMITED', message: 'Too many requests. Try again in a minute.' });
  });
});

describe('view and scuttle', () => {
  it('answers NOT_FOUND for unknown and malformed ids', async () => {
    for (const id of ['zzzz', 'ab', '../x', 'ABCD']) {
      const res = await server.app.inject({ method: 'GET', url: `/api/deployments/${encodeURIComponent(id)}`, remoteAddress: freshIp() });
      expect(res.statusCode).toBe(404);
      expect(errorOf(res).code).toBe('NOT_FOUND');
    }
  });

  it('refuses a wrong or missing manage token', async () => {
    const { created } = await shipStatic();
    for (const headers of [{ 'x-manage-token': 'nope' }, {}]) {
      const res = await server.app.inject({
        method: 'DELETE',
        url: `/api/deployments/${created.id}`,
        remoteAddress: freshIp(),
        headers: { origin: APP_ORIGIN, ...headers },
      });
      expect(res.statusCode).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
    expect((await site(created.label)).statusCode).toBe(200);
  });

  it('scuttles a live site: files gone, departed page, slot freed', async () => {
    const { created, ip } = await shipStatic();
    const res = await server.app.inject({
      method: 'DELETE',
      url: `/api/deployments/${created.id}`,
      remoteAddress: ip,
      headers: { origin: APP_ORIGIN, 'x-manage-token': created.manageToken },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<PublicDeployment>()).toMatchObject({ status: 'scuttled', endedAt: expect.any(Number) });
    expect(existsSync(join(server.config.sitesDir, created.label))).toBe(false);
    const page = await site(created.label);
    expect(page.statusCode).toBe(404);
    expect(page.body).toContain('This shipment has departed.');
    expect((await get<MeResponse>('/api/me', ip)).liveCount).toBe(0);
  });

  it('scuttles a queued job before it runs', async () => {
    // Pausing would refuse the upload itself, so hold the queue instead.
    const queue = server.app.ship.queue;
    const pump = queue.pump.bind(queue);
    queue.pump = () => {};
    try {
      const res = await upload(staticZip());
      const { id, manageToken } = res.json<CreateDeploymentResponse>();
      expect((await get<PublicDeployment>(`/api/deployments/${id}`)).queuePosition).toBe(1);
      const del = await server.app.inject({
        method: 'DELETE',
        url: `/api/deployments/${id}`,
        remoteAddress: freshIp(),
        headers: { origin: APP_ORIGIN, 'x-manage-token': manageToken },
      });
      expect(del.json<PublicDeployment>()).toMatchObject({ status: 'scuttled', queuePosition: null });
      expect(queue.length).toBe(0);
      buildsEmpty();
    } finally {
      queue.pump = pump;
    }
  });
});

describe('dev site serving', () => {
  it('shows the departed page with 404 for an unknown or malformed label', async () => {
    for (const label of ['gone-abcd', 'bad_label', '-x', 'a.b']) {
      const res = await site(label);
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain('This shipment has departed.');
      expect(res.headers['content-security-policy']).toBe('sandbox allow-scripts allow-popups');
    }
  });

  it("serves the departed page's fonts with 200, and nothing else from outside its folder", async () => {
    const font = await site('gone-abcd', '/_departed/saira-stencil-one-latin-400-normal.woff2');
    expect(font.statusCode).toBe(200);
    expect(font.headers['content-type']).toBe('font/woff2');
    expect(font.headers['access-control-allow-origin']).toBe('*');
    for (const path of ['/_departed/../../api/package.json', '/_departed/%2e%2e/%2e%2e/api/package.json', '/_departed/missing.woff2']) {
      const res = await site('gone-abcd', path);
      expect(res.statusCode, path).toBe(404);
      expect(res.body).toContain('This shipment has departed.');
    }
  });

  it('never serves files outside the site folder', async () => {
    const { created } = await shipStatic();
    writeFileSync(join(server.config.sitesDir, 'secret.txt'), 'SECRET');
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/%00']) {
      const res = await site(created.label, path);
      expect(res.body).not.toContain('SECRET');
    }
  });

  it('refuses writes to a site', async () => {
    const { created } = await shipStatic();
    const res = await server.app.inject({ method: 'POST', url: '/', headers: { host: `${created.label}.ship.localhost:3001` } });
    expect(res.statusCode).toBe(405);
  });
});

describe('repo URL deploys (M6)', () => {
  type Repo = { private?: boolean; size?: number; branches?: string[]; tar?: TarEntry[] };
  let repos: Record<string, Repo>;
  let calls: string[];
  const staticTar = (): TarEntry[] =>
    fixtureEntries('static').map((e) => ({ path: e.name.slice('static/'.length), data: e.data }));

  beforeEach(() => {
    calls = [];
    repos = {
      'awwwryan/ship-demo': { tar: staticTar() },
      'a/site': { tar: staticTar(), branches: ['main', 'dev'] },
      'a/secret': { private: true },
      'a/huge': { size: 102_401 },
    };
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = new URL(String(input));
      calls.push(url.href);
      if (url.hostname === 'codeload.github.com') {
        const [, owner, name] = url.pathname.split('/');
        return new Response(makeTarball(repos[`${owner}/${name}`.toLowerCase()]!.tar!));
      }
      const [, , owner, name, kind, ...rest] = url.pathname.split('/');
      const repo = repos[`${owner}/${name}`.toLowerCase()];
      if (!repo || repo.private) return new Response('{}', { status: 404 });
      if (kind === 'tarball')
        return new Response(null, { status: 302, headers: { location: `https://codeload.github.com/${owner}/${name}/legacy.tar.gz` } });
      if (kind === 'branches') return new Response('{}', { status: repo.branches?.includes(rest.join('/')) ? 200 : 404 });
      return Response.json({ private: false, default_branch: 'main', size: repo.size ?? 10 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const deploy = (source: Record<string, unknown>, ip = freshIp(), cookies: Record<string, string> = {}) =>
    server.app.inject({
      method: 'POST',
      url: '/api/deployments',
      remoteAddress: ip,
      payload: { source: { type: 'repo', ...source } },
      headers: { origin: APP_ORIGIN },
      cookies,
    });
  /** A signed dev session cookie for GitHub account `login`. */
  const session = (login: string) => ({
    ship_session: server.app.signCookie(JSON.stringify({ id: '42', login, exp: Date.now() + 60_000 })),
  });

  it('deploys a repo, keeping its branch and root folder', async () => {
    const res = await deploy({ url: 'https://github.com/a/site/tree/dev' });
    expect(res.statusCode, res.body).toBe(201);
    const created = res.json<CreateDeploymentResponse>();
    expect(created.label).toMatch(/^site-[a-z0-9]{4}$/);
    const d = await settle(created.id);
    expect(d).toMatchObject({ status: 'live', sourceType: 'repo', origin: 'a/site', branch: 'dev', root: '/', framework: 'static' });
    expect((await site(d.label)).body).toContain('Static fixture');
    buildsEmpty();
  });

  it("deploys a connected account's repo as a GitHub source, owned by the session's login", async () => {
    const res = await deploy({ type: 'github', repo: 'site', branch: 'dev', url: 'github.com/other/x' }, freshIp(), session('a'));
    expect(res.statusCode, res.body).toBe(201);
    const d = await settle(res.json<CreateDeploymentResponse>().id);
    expect(d).toMatchObject({ status: 'live', sourceType: 'github', origin: 'a/site', branch: 'dev' });
  });

  it('refuses a GitHub source name that is not a plain repo name', async () => {
    for (const repo of ['site/tree/dev', '../site', 'other/site', ''])
      expect(errorOf(await deploy({ type: 'github', repo }, freshIp(), session('a'))).code).toBe('BAD_REPO_URL');
    expect(errorOf(await deploy({ type: 'github', repo: 'secret' }, freshIp(), session('a'))).code).toBe('REPO_NOT_FOUND');
  });

  it('records the default branch from the lookup when none is given', async () => {
    const d = await settle((await deploy({ url: 'github.com/a/site' })).json<CreateDeploymentResponse>().id);
    expect(d).toMatchObject({ status: 'live', branch: 'main' });
  });

  it('deploys the demo repo without any lookup', async () => {
    const res = await deploy({ url: 'github.com/AwwwRyan/ship-demo' });
    const d = await settle(res.json<CreateDeploymentResponse>().id);
    expect(d).toMatchObject({ status: 'live', origin: 'AwwwRyan/ship-demo', branch: null, root: '/' });
    // Straight to codeload: no API call, so a drained token quota can't stop the demo.
    expect(calls).toEqual(['https://codeload.github.com/AwwwRyan/ship-demo/tar.gz/HEAD']);
  });

  it('fails a missing root folder at fetch, using no live slot', async () => {
    const d = await settle((await deploy({ url: 'github.com/a/site', root: 'docs/' })).json<CreateDeploymentResponse>().id);
    expect(d).toMatchObject({
      status: 'failed',
      root: '/docs',
      error: { code: 'ROOT_NOT_FOUND', message: "There's no /docs folder in this repo.", step: 'fetch' },
    });
    buildsEmpty();
  });

  const refusals: [string, Record<string, unknown>, number, string][] = [
    ['a bad URL', { url: 'gitlab.com/a/site' }, 400, 'BAD_REPO_URL'],
    ['a missing URL', {}, 400, 'BAD_REPO_URL'],
    ['a GitHub source without a session', { type: 'github', repo: 'site' }, 401, 'NOT_CONNECTED'],
    ['a missing repo', { url: 'github.com/a/nope' }, 422, 'REPO_NOT_FOUND'],
    ['a private repo', { url: 'github.com/a/secret' }, 422, 'REPO_NOT_FOUND'],
    ['a repo over 100 MB', { url: 'github.com/a/huge' }, 422, 'REPO_TOO_LARGE'],
    ['a missing branch', { url: 'github.com/a/site', branch: 'gone' }, 422, 'BRANCH_NOT_FOUND'],
    ['a branch with ..', { url: 'github.com/a/site', branch: 'a/../b' }, 422, 'BRANCH_NOT_FOUND'],
    ['a branch in the URL with %', { url: 'github.com/a/site/tree/a%2Fb' }, 422, 'BRANCH_NOT_FOUND'],
    ['a root folder outside the repo', { url: 'github.com/a/site', root: '../x' }, 422, 'ROOT_NOT_FOUND'],
  ];
  for (const [title, source, status, code] of refusals) {
    it(`refuses ${title} with no row and no attempt`, async () => {
      const ip = freshIp();
      const before = server.app.ship.db.prepare('SELECT count(*) n FROM deployments').get();
      const res = await deploy({ ...source }, ip);
      expect(res.statusCode, res.body).toBe(status);
      expect(errorOf(res).code).toBe(code);
      expect(server.app.ship.db.prepare('SELECT count(*) n FROM deployments').get()).toEqual(before);
      buildsEmpty();
    });
  }

  it('refuses a branch with the SPEC copy', async () => {
    expect(errorOf(await deploy({ url: 'github.com/a/site', branch: 'gone' })).message).toBe(
      "There's no branch called gone in this repo.",
    );
  });

  it('caches a refused lookup', async () => {
    await deploy({ url: 'github.com/a/cached' });
    await deploy({ url: 'github.com/a/cached' });
    expect(calls.filter((c) => c.endsWith('/repos/a/cached'))).toHaveLength(1);
  });

  describe('redeploy (section 4.1)', () => {
    const page = (text: string): TarEntry[] => [{ path: 'index.html', data: Buffer.from(`<html><body><h1>${text}</h1></body></html>`) }];
    const redeploy = (id: string, token: string | null, ip = freshIp()) =>
      server.app.inject({
        method: 'POST',
        url: `/api/deployments/${id}/redeploy`,
        remoteAddress: ip,
        headers: { origin: APP_ORIGIN, ...(token === null ? {} : { 'x-manage-token': token }) },
      });
    const logOf = (id: string) =>
      server.app.ship.db.prepare('SELECT seq, line FROM build_logs WHERE deployment_id = ? ORDER BY seq').all(id) as {
        seq: number;
        line: string;
      }[];
    const shipped = () => Number((server.app.ship.db.prepare(`SELECT value FROM settings WHERE key = 'total_shipped'`).get() as { value: string }).value);

    async function liveRepo(ip: string) {
      repos['a/site']!.tar = page('version one');
      const created = (await deploy({ url: 'github.com/a/site' }, ip)).json<CreateDeploymentResponse>();
      return { created, first: await settle(created.id) };
    }

    it('replaces the site in place, keeping the subdomain and the original expiry', async () => {
      const ip = freshIp();
      const { created, first } = await liveRepo(ip);
      expect(first.status).toBe('live');
      const before = shipped();
      repos['a/site']!.tar = page('version two');

      const res = await redeploy(created.id, created.manageToken, ip);
      expect(res.statusCode, res.body).toBe(200);
      // An empty queue starts it at once.
      expect(['queued', 'fetching']).toContain(res.json<PublicDeployment>().status);
      const after = await settle(created.id);
      expect(after).toMatchObject({ status: 'live', label: first.label, liveAt: first.liveAt, expiresAt: first.expiresAt, error: null });
      const html = (await site(first.label)).body;
      expect(html).toContain('version two');
      expect(html).toContain(`data-expires="${first.expiresAt}"`);
      // The log starts over at 1; no slot or "shipped" count is added; one more build attempt.
      expect(logOf(created.id)[0]).toMatchObject({ seq: 1, line: expect.stringMatching(/^Fetching a\/site@main/) });
      expect(logOf(created.id).filter((l) => l.line.startsWith('Fetching'))).toHaveLength(1);
      expect(shipped()).toBe(before);
      const me = await get<MeResponse>('/api/me', ip);
      expect(me.liveCount).toBe(1);
      expect(me.attemptsLeft).toBe(8);
      expect(readdirSync(server.config.sitesDir).filter((n) => n.startsWith('.'))).toEqual([]);
      buildsEmpty();
    });

    it('keeps the old version live when the redeploy fails, with the error as "last redeploy"', async () => {
      const ip = freshIp();
      const { created, first } = await liveRepo(ip);
      repos['a/site']!.tar = [{ path: 'readme.md', data: Buffer.from('no site here') }];
      expect((await redeploy(created.id, created.manageToken, ip)).statusCode).toBe(200);
      const after = await settle(created.id);
      expect(after).toMatchObject({ status: 'live', endedAt: null, expiresAt: first.expiresAt, error: { code: 'UNSUPPORTED', step: 'detect' } });
      expect((await site(first.label)).body).toContain('version one');
      buildsEmpty();
    });

    it('needs the manage token', async () => {
      const { created } = await liveRepo(freshIp());
      for (const token of [null, 'wrong']) expect(errorOf(await redeploy(created.id, token))).toMatchObject({ code: 'FORBIDDEN' });
    });

    it('refuses a zip shipment with REDEPLOY_ZIP', async () => {
      const { created } = await shipStatic();
      const res = await redeploy(created.id, created.manageToken);
      expect(res.statusCode).toBe(409);
      expect(errorOf(res).code).toBe('REDEPLOY_ZIP');
    });

    it('refuses a shipment that is not live with NOT_LIVE', async () => {
      const created = (await deploy({ url: 'github.com/a/site', root: 'missing' })).json<CreateDeploymentResponse>();
      expect((await settle(created.id)).status).toBe('failed');
      const res = await redeploy(created.id, created.manageToken);
      expect(res.statusCode).toBe(409);
      expect(errorOf(res).code).toBe('NOT_LIVE');
    });

    it('refuses a second redeploy while one is running, from any network', async () => {
      const { created } = await liveRepo(freshIp());
      server.app.ship.db.prepare(`UPDATE deployments SET status = 'building' WHERE id = ?`).run(created.id);
      expect(errorOf(await redeploy(created.id, created.manageToken)).code).toBe('BUILD_IN_FLIGHT');
      server.app.ship.db.prepare(`UPDATE deployments SET status = 'live' WHERE id = ?`).run(created.id);
    });

    it('works at the live limit and the global cap: it holds its slot already', async () => {
      const ip = freshIp();
      const { created } = await liveRepo(ip);
      await shipStatic(ip);
      await shipStatic(ip);
      expect(errorOf(await upload(staticZip(), { ip })).code).toBe('LIVE_LIMIT');
      expect((await redeploy(created.id, created.manageToken, ip)).statusCode).toBe(200);
      expect((await settle(created.id)).status).toBe('live');
    });
  });
});
