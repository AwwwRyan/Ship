import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ErrorBody, GitHubReposResponse, MeResponse } from '@ship/shared';
import { APP_ORIGIN, testServer } from '../test/server.js';

type Server = Awaited<ReturnType<typeof testServer>>;
const OAUTH = { githubClientId: 'client-id', githubClientSecret: 'client-secret', githubToken: 'server-token' };

let server: Server;
let calls: { url: string; init: RequestInit }[];
let respond: (url: string, init: RequestInit) => Response;

beforeAll(async () => {
  server = await testServer(OAUTH);
});
afterAll(() => server.close());
beforeEach(() => {
  calls = [];
  respond = (url) => {
    if (url === 'https://github.com/login/oauth/access_token') return Response.json({ access_token: 'user-token' });
    if (url === 'https://api.github.com/user') return Response.json({ id: 42, login: 'octo-cat' });
    return new Response('{}', { status: 404 });
  };
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return respond(String(input), init);
  });
});
afterEach(() => vi.unstubAllGlobals());

type Cookie = { name: string; value: string; maxAge?: number; secure?: boolean; httpOnly?: boolean; sameSite?: string; path?: string };
type Res = { headers: Record<string, unknown>; cookies: Cookie[] };
const cookieOf = (res: Res, name: string) => res.cookies.find((c) => c.name === name);

const inject = (url: string, cookies: Record<string, string> = {}, app = server.app) =>
  app.inject({ method: 'GET', url, cookies });

/** Runs start, then the callback with the state GitHub would send back (or `state` to tamper with it). */
async function connect(opts: { state?: string; stateCookie?: string | null } = {}, app = server.app) {
  const start = await inject('/api/auth/github/start', {}, app);
  const stateCookie = cookieOf(start, 'ship_oauth_state')!.value;
  const sent = new URL(start.headers.location as string).searchParams.get('state')!;
  const cookies: Record<string, string> = opts.stateCookie === null ? {} : { ship_oauth_state: opts.stateCookie ?? stateCookie };
  return inject(`/api/auth/github/callback?code=abc&state=${encodeURIComponent(opts.state ?? sent)}`, cookies, app);
}

const me = (cookies: Record<string, string>) => inject('/api/me', cookies).then((r) => r.json<MeResponse>());

describe('Connect GitHub', () => {
  it('starts OAuth with no scopes and a random state in a signed cookie', async () => {
    const res = await inject('/api/auth/github/start');
    expect(res.statusCode).toBe(302);
    const url = new URL(res.headers.location as string);
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('client-id');
    expect(url.searchParams.get('redirect_uri')).toBe(`${APP_ORIGIN}/api/auth/github/callback`);
    expect(url.searchParams.has('scope')).toBe(false);
    const state = url.searchParams.get('state')!;
    expect(state).toMatch(/^[\w-]{43}$/);
    const cookie = cookieOf(res, 'ship_oauth_state')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 600 });
    expect(cookie.value).not.toBe(state); // signed
    expect(server.app.unsignCookie(cookie.value)).toMatchObject({ valid: true, value: state });
    const again = new URL((await inject('/api/auth/github/start')).headers.location as string);
    expect(again.searchParams.get('state')).not.toBe(state);
  });

  it('sets a signed session cookie with the GitHub id and login, and keeps no token', async () => {
    const res = await connect();
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/?github=connected');
    expect(calls.map((c) => c.url)).toEqual(['https://github.com/login/oauth/access_token', 'https://api.github.com/user']);
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({ client_id: 'client-id', client_secret: 'client-secret', code: 'abc' });
    expect((calls[1]!.init.headers as Record<string, string>).authorization).toBe('Bearer user-token');

    const cookie = cookieOf(res, 'ship_session')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 7 * 86_400 });
    expect(cookie.secure).toBeFalsy(); // dev is plain HTTP
    expect(JSON.stringify(res.headers)).not.toContain('user-token');
    expect(cookieOf(res, 'ship_oauth_state')!.value).toBe(''); // state is single use

    expect((await me({ ship_session: cookie.value })).identity).toEqual({ type: 'github', login: 'octo-cat' });
  });

  it('refuses a bad, missing or tampered state without calling GitHub', async () => {
    const tampered = (await inject('/api/auth/github/start')).cookies[0]!.value.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
    for (const opts of [{ state: 'wrong' }, { stateCookie: null }, { stateCookie: tampered }, { stateCookie: 'unsigned' }]) {
      const res = await connect(opts);
      expect(res.headers.location).toBe('/?github=failed');
      expect(cookieOf(res, 'ship_session')).toBeUndefined();
    }
    expect(calls).toEqual([]);
  });

  it('fails cleanly when GitHub refuses the code or is unreachable', async () => {
    respond = () => Response.json({ error: 'bad_verification_code' });
    expect((await connect()).headers.location).toBe('/?github=failed');
    respond = () => {
      throw new TypeError('fetch failed');
    };
    const res = await connect();
    expect(res.headers.location).toBe('/?github=failed');
    expect(cookieOf(res, 'ship_session')).toBeUndefined();
  });

  it('treats a tampered, forged or expired session as signed out', async () => {
    const value = cookieOf(await connect(), 'ship_session')!.value;
    const forged = JSON.stringify({ id: '1', login: 'admin', exp: Date.now() + 60_000 });
    const expired = server.app.signCookie(JSON.stringify({ id: '42', login: 'octo-cat', exp: Date.now() - 1 }));
    for (const cookie of [value.replace('octo-cat', 'octo-cbt'), forged, expired, server.app.signCookie('not json')])
      expect((await me({ ship_session: cookie })).identity).toEqual({ type: 'anonymous' });
  });

  it('logs out by clearing the cookie, only from the app origin', async () => {
    const value = cookieOf(await connect(), 'ship_session')!.value;
    const bad = await server.app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { ship_session: value } });
    expect(bad.json<ErrorBody>().error.code).toBe('BAD_ORIGIN');
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { ship_session: value },
      headers: { origin: APP_ORIGIN },
    });
    expect(res.statusCode).toBe(204);
    expect(cookieOf(res, 'ship_session')).toMatchObject({ value: '', path: '/' });
  });

  it("lists the account's public repos with the server token", async () => {
    respond = (url) =>
      url.startsWith('https://api.github.com/users/')
        ? Response.json([
            { name: 'site', description: 'My site', private: false },
            { name: 'hidden', description: null, private: true },
          ])
        : new Response('{}', { status: 404 });
    const value = server.app.signCookie(JSON.stringify({ id: '42', login: 'octo-cat', exp: Date.now() + 60_000 }));
    const res = await inject('/api/github/repos', { ship_session: value });
    expect(res.json<GitHubReposResponse>()).toEqual({ login: 'octo-cat', repos: [{ name: 'site', description: 'My site' }] });
    expect(calls[0]!.url).toBe('https://api.github.com/users/octo-cat/repos?type=owner&sort=pushed&per_page=100');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer server-token');
  });

  it('refuses the repo list without a session', async () => {
    const res = await inject('/api/github/repos');
    expect(res.statusCode).toBe(401);
    expect(res.json<ErrorBody>().error.code).toBe('NOT_CONNECTED');
  });
});

describe('Connect GitHub in production', () => {
  it('uses __Host- cookies with Secure', async () => {
    const prod = await testServer({ ...OAUTH, production: true });
    try {
      const start = await inject('/api/auth/github/start', {}, prod.app);
      const state = start.cookies.find((c) => c.name === '__Host-ship_oauth_state')!;
      expect(state).toMatchObject({ secure: true, path: '/' });
      const sent = new URL(start.headers.location as string).searchParams.get('state')!;
      const res = await inject(`/api/auth/github/callback?code=abc&state=${sent}`, { '__Host-ship_oauth_state': state.value }, prod.app);
      expect(res.headers.location).toBe('/?github=connected');
      expect(cookieOf(res, '__Host-ship_session')).toMatchObject({ secure: true, httpOnly: true, path: '/', sameSite: 'Lax' });
      expect(cookieOf(res, 'ship_session')).toBeUndefined();
    } finally {
      await prod.close();
    }
  });
});

describe('without an OAuth app', () => {
  it('has no auth routes', async () => {
    const plain = await testServer({ githubClientId: undefined, githubClientSecret: undefined });
    try {
      for (const url of ['/api/auth/github/start', '/api/auth/github/callback', '/api/github/repos'])
        expect((await inject(url, {}, plain.app)).statusCode).toBe(404);
    } finally {
      await plain.close();
    }
  });
});
