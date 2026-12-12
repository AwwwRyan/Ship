// GitHub REST calls for repo sources (design doc sections 1, 4 and 13; D4; R7).
import type { FastifyBaseLogger } from 'fastify';
import { DEMO_REPO, type GitHubReposResponse } from '@ship/shared';
import { ApiError } from './errors.js';

const API = 'https://api.github.com';
const CODELOAD = 'codeload.github.com';
const CACHE_MS = 5 * 60_000;
const CACHE_MAX = 500;

export interface RepoInfo {
  defaultBranch: string;
  /** KB, as GitHub reports it */
  size: number;
}

export interface GitHubUser {
  id: string;
  login: string;
}

/** GitHub's login rule: letters, digits and single inner hyphens, at most 39. */
export const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** Each `/`-separated part encoded, so a branch can't change the API path. */
const encodeBranch = (branch: string) => branch.split('/').map(encodeURIComponent).join('/');

export class GitHub {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly token: string | undefined,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** A GET on the API with the token; on 401 it logs and retries without one (public repos, 60/h). */
  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    const send = (token: string | undefined) =>
      fetch(API + path, {
        ...init,
        headers: {
          accept: 'application/vnd.github+json',
          'user-agent': 'ship',
          'x-github-api-version': '2022-11-28',
          ...(token && { authorization: `Bearer ${token}` }),
        },
      });
    let res = await send(this.token);
    if (res.status === 401 && this.token) {
      this.log.error('GITHUB_TOKEN rejected');
      res = await send(undefined);
    }
    if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
      this.log.error('GitHub rate limit reached');
      throw new ApiError('QUEUE_FULL');
    }
    return res;
  }

  /** 200 → the JSON, 404/403/451 → null (Ship can't see it); anything else is GitHub having trouble. */
  private async lookup<T>(key: string, path: string, pick: (json: never) => T): Promise<T | null> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value as T | null;

    const res = await this.request(path);
    let value: T | null;
    if (res.ok) value = pick((await res.json()) as never);
    else if ([403, 404, 451].includes(res.status)) value = null;
    else {
      this.log.warn({ status: res.status }, 'GitHub lookup failed');
      throw new ApiError('QUEUE_FULL');
    }
    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  /** Null for a missing or private repo. */
  getRepo(owner: string, repo: string): Promise<RepoInfo | null> {
    return this.lookup(
      `repo ${owner}/${repo}`.toLowerCase(),
      `/repos/${owner}/${repo}`,
      (json: { private: boolean; default_branch: string; size: number }) =>
        json.private ? null : { defaultBranch: json.default_branch, size: json.size },
    );
  }

  async hasBranch(owner: string, repo: string, branch: string): Promise<boolean> {
    const found = await this.lookup(
      `branch ${owner}/${repo}`.toLowerCase() + ` ${branch}`,
      `/repos/${owner}/${repo}/branches/${encodeBranch(branch)}`,
      () => true,
    );
    return found === true;
  }

  /** Public repos the account owns, most recently pushed first (design doc section 10). Server token, cached. */
  async listUserRepos(login: string): Promise<GitHubReposResponse['repos']> {
    const repos = await this.lookup(
      `repos ${login}`.toLowerCase(),
      `/users/${encodeURIComponent(login)}/repos?type=owner&sort=pushed&per_page=100`,
      (json: { name: string; description: string | null; private: boolean }[]) =>
        json.filter((r) => !r.private).map((r) => ({ name: r.name, description: r.description })),
    );
    return repos ?? [];
  }

  /**
   * OAuth callback: trades the code for a user token, reads who it belongs to, and drops the token
   * (identity only, SPEC 3.2). Null when GitHub refuses the code or answers oddly.
   */
  async identify(clientId: string, clientSecret: string, code: string, redirectUri: string): Promise<GitHubUser | null> {
    const headers = { accept: 'application/json', 'user-agent': 'ship' };
    const exchange = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }),
      redirect: 'error',
    });
    const { access_token: token } = (await exchange.json().catch(() => ({}))) as { access_token?: unknown };
    if (!exchange.ok || typeof token !== 'string') {
      this.log.warn({ status: exchange.status }, 'GitHub OAuth code exchange failed');
      return null;
    }
    const res = await fetch(`${API}/user`, {
      headers: { ...headers, authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' },
      redirect: 'error',
    });
    const user = (await res.json().catch(() => ({}))) as { id?: unknown; login?: unknown };
    if (!res.ok || typeof user.id !== 'number' || typeof user.login !== 'string' || !LOGIN.test(user.login)) {
      this.log.warn({ status: res.status }, 'GitHub user lookup failed');
      return null;
    }
    return { id: String(user.id), login: user.login };
  }

  /**
   * The tarball body, always fetched from codeload.github.com over https without the token and
   * with no redirects. For other repos the API names the URL (a redirect, followed by hand).
   */
  async tarball(owner: string, repo: string, branch: string | null, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const demo =
      !branch && owner.toLowerCase() === DEMO_REPO.owner.toLowerCase() && repo.toLowerCase() === DEMO_REPO.repo.toLowerCase();
    // The demo goes straight to codeload, off the API quota: anyone can spend the token (D4).
    const target = demo ? new URL(`https://${CODELOAD}/${DEMO_REPO.owner}/${DEMO_REPO.repo}/tar.gz/HEAD`) : await this.tarballUrl(owner, repo, branch, signal);
    const body = await fetch(target, { redirect: 'error', signal, headers: { 'user-agent': 'ship' } });
    if (!body.ok || !body.body) throw new ApiError('BUILD_FAILED', { step: 'fetch' });
    return body.body;
  }

  private async tarballUrl(owner: string, repo: string, branch: string | null, signal: AbortSignal): Promise<URL> {
    const path = `/repos/${owner}/${repo}/tarball${branch ? `/${encodeBranch(branch)}` : ''}`;
    const res = await this.request(path, { redirect: 'manual', signal });
    if (res.status === 404) throw new ApiError(branch ? 'BRANCH_NOT_FOUND' : 'REPO_NOT_FOUND', branch ? { branch } : {});
    const location = res.headers.get('location');
    const target = location && res.status >= 300 && res.status < 400 ? new URL(location, API) : null;
    if (!target || target.protocol !== 'https:' || target.hostname !== CODELOAD) {
      this.log.warn({ status: res.status, host: target?.hostname }, 'unexpected tarball response');
      throw new ApiError('BUILD_FAILED', { step: 'fetch' });
    }
    return target;
  }
}
