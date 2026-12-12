import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyBaseLogger } from 'fastify';
import { GitHub } from './github.js';

type Call = { url: string; init: RequestInit & { headers?: Record<string, string> } };
let calls: Call[];
let respond: (url: string, init: Call['init']) => Response;
const log = { error: vi.fn(), warn: vi.fn() } as unknown as FastifyBaseLogger;

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', async (input: string | URL, init: Call['init'] = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return respond(url, init);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const code = (p: Promise<unknown>) => p.then(() => 'ok', (err: { code?: string }) => err.code);
const signal = new AbortController().signal;

describe('GitHub lookups', () => {
  it('reads a public repo and sends the token', async () => {
    respond = () => json({ private: false, default_branch: 'main', size: 120 });
    const gh = new GitHub('tok', log);
    expect(await gh.getRepo('AwwwRyan', 'ship-demo')).toEqual({ defaultBranch: 'main', size: 120 });
    expect(calls[0]!.url).toBe('https://api.github.com/repos/AwwwRyan/ship-demo');
    expect(calls[0]!.init.headers!.authorization).toBe('Bearer tok');
  });

  it('treats a missing or private repo as not found', async () => {
    const gh = new GitHub('tok', log);
    respond = () => json({ message: 'Not Found' }, 404);
    expect(await gh.getRepo('a', 'gone')).toBeNull();
    respond = () => json({ private: true, default_branch: 'main', size: 1 });
    expect(await gh.getRepo('a', 'secret')).toBeNull();
  });

  it('caches answers, refusals included, for 5 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const gh = new GitHub('tok', log);
    respond = () => json({}, 404);
    await gh.getRepo('A', 'B');
    await gh.getRepo('a', 'b');
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(5 * 60_000 + 1);
    await gh.getRepo('a', 'b');
    expect(calls).toHaveLength(2);
  });

  it('encodes each part of a branch', async () => {
    respond = () => json({ name: 'x' });
    const gh = new GitHub('tok', log);
    expect(await gh.hasBranch('a', 'b', 'feature/x.y')).toBe(true);
    expect(calls[0]!.url).toBe('https://api.github.com/repos/a/b/branches/feature/x.y');
    respond = () => json({}, 404);
    expect(await gh.hasBranch('a', 'b', 'nope')).toBe(false);
  });

  it('logs a rejected token and retries without it', async () => {
    respond = (_url, init) =>
      init.headers!.authorization ? json({}, 401) : json({ private: false, default_branch: 'main', size: 1 });
    const gh = new GitHub('expired', log);
    expect(await gh.getRepo('a', 'b')).not.toBeNull();
    expect(log.error).toHaveBeenCalledWith('GITHUB_TOKEN rejected');
    expect(calls[1]!.init.headers!.authorization).toBeUndefined();
  });

  it('says Ship is busy when the rate limit is used up or GitHub fails', async () => {
    const gh = new GitHub(undefined, log);
    respond = () => json({}, 403, { 'x-ratelimit-remaining': '0' });
    expect(await code(gh.getRepo('a', 'b'))).toBe('QUEUE_FULL');
    respond = () => json({}, 502);
    expect(await code(gh.getRepo('a', 'c'))).toBe('QUEUE_FULL');
  });
});

describe('GitHub tarball', () => {
  const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

  it('follows the redirect to codeload without the token', async () => {
    respond = (url) =>
      url.startsWith('https://api.github.com/')
        ? redirect('https://codeload.github.com/a/b/legacy.tar.gz/refs/heads/main')
        : new Response('tarball');
    const body = await new GitHub('tok', log).tarball('a', 'b', 'main', signal);
    expect(await new Response(body).text()).toBe('tarball');
    expect(calls[0]!.url).toBe('https://api.github.com/repos/a/b/tarball/main');
    expect(calls[0]!.init.redirect).toBe('manual');
    expect(calls[1]!.url).toBe('https://codeload.github.com/a/b/legacy.tar.gz/refs/heads/main');
    expect(calls[1]!.init.headers).not.toHaveProperty('authorization');
    expect(calls[1]!.init.redirect).toBe('error');
  });

  it('fetches the demo straight from codeload, never touching the API quota', async () => {
    respond = () => new Response('demo');
    const body = await new GitHub('tok', log).tarball('awwwryan', 'Ship-Demo', null, signal);
    expect(await new Response(body).text()).toBe('demo');
    expect(calls.map((c) => c.url)).toEqual(['https://codeload.github.com/AwwwRyan/ship-demo/tar.gz/HEAD']);
    expect(calls[0]!.init.headers).not.toHaveProperty('authorization');
  });

  it('asks for the default branch when none is given', async () => {
    respond = (url) => (url.includes('api.github.com') ? redirect('https://codeload.github.com/x') : new Response('t'));
    await new GitHub('tok', log).tarball('a', 'b', null, signal);
    expect(calls[0]!.url).toBe('https://api.github.com/repos/a/b/tarball');
  });

  it.each([
    'https://evil.example/a.tar.gz',
    'http://codeload.github.com/a.tar.gz',
    'https://codeload.github.com.evil.example/a',
    'https://169.254.169.254/latest/meta-data',
  ])('refuses a redirect to %s', async (location) => {
    respond = () => redirect(location);
    expect(await code(new GitHub('tok', log).tarball('a', 'b', null, signal))).toBe('BUILD_FAILED');
    expect(calls).toHaveLength(1);
  });

  it('refuses a body without a redirect', async () => {
    respond = () => new Response('tarball');
    expect(await code(new GitHub('tok', log).tarball('a', 'b', null, signal))).toBe('BUILD_FAILED');
  });

  it('maps a 404 to the missing repo or branch', async () => {
    respond = () => json({}, 404);
    const gh = new GitHub('tok', log);
    expect(await code(gh.tarball('a', 'b', null, signal))).toBe('REPO_NOT_FOUND');
    await expect(gh.tarball('a', 'b', 'dev', signal)).rejects.toThrow("There's no branch called dev in this repo.");
  });
});

describe('GitHub OAuth identity', () => {
  it('returns the id and login, and null for an odd answer', async () => {
    const user = (body: unknown) => (url: string) =>
      url.endsWith('/access_token') ? json({ access_token: 't' }) : json(body);
    const gh = new GitHub('tok', log);
    respond = user({ id: 7, login: 'a-b' });
    expect(await gh.identify('c', 's', 'code', 'http://x/cb')).toEqual({ id: '7', login: 'a-b' });
    for (const body of [{ id: '7', login: 'a' }, { id: 7, login: 'a/../b' }, { id: 7, login: '-a' }, {}]) {
      respond = user(body);
      expect(await gh.identify('c', 's', 'code', 'http://x/cb')).toBeNull();
    }
  });

  it('returns no repos for a login GitHub no longer knows', async () => {
    respond = () => json({ message: 'Not Found' }, 404);
    expect(await new GitHub('tok', log).listUserRepos('gone')).toEqual([]);
  });
});
