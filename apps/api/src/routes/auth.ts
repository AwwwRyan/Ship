// Connect GitHub (SPEC 3.2, design doc section 10): identity-only OAuth, a signed session cookie, the repo list.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { GitHubReposResponse } from '@ship/shared';
import type { Config } from '../config.js';
import { ApiError } from '../errors.js';
import type { GitHubUser } from '../github.js';
import type { Ship } from '../server.js';
import { sha256 } from './deployments.js';

const SESSION_DAYS = 7;
const STATE_MAX_AGE_S = 600;

// `__Host-` stops a deployed site planting a cookie with the same name (D2); browsers need Secure for it, so dev uses plain names.
const cookieNames = (config: Config) =>
  config.production
    ? { session: '__Host-ship_session', state: '__Host-ship_oauth_state' }
    : { session: 'ship_session', state: 'ship_oauth_state' };

const cookieOptions = (config: Config) =>
  ({ path: '/', httpOnly: true, sameSite: 'lax', secure: config.production }) as const;

/** The signed cookie's value, or null when it's missing, tampered with or malformed. */
function unsigned(req: FastifyRequest, name: string): string | null {
  const raw = req.cookies?.[name];
  if (!raw) return null;
  const { valid, value } = req.unsignCookie(raw);
  return valid ? value : null;
}

/** The connected GitHub account, if the session cookie is valid and not past its expiry. */
export function readSession(config: Config, req: FastifyRequest): GitHubUser | null {
  const value = unsigned(req, cookieNames(config).session);
  if (!value) return null;
  try {
    const s = JSON.parse(value) as Partial<GitHubUser & { exp: number }>;
    if (typeof s.id === 'string' && typeof s.login === 'string' && typeof s.exp === 'number' && s.exp > Date.now())
      return { id: s.id, login: s.login };
  } catch {
    // A valid signature over bad JSON can only come from an older format; treat it as signed out.
  }
  return null;
}

export async function authRoutes(app: FastifyInstance, { ship }: { ship: Ship }) {
  const { config } = ship;
  const { githubClientId: clientId, githubClientSecret: clientSecret } = config;
  // Without an OAuth app these routes don't exist (404) and the landing hides Connect GitHub.
  if (!clientId || !clientSecret) return;

  const names = cookieNames(config);
  const options = cookieOptions(config);
  const redirectUri = `${config.appOrigin}/api/auth/github/callback`;

  app.get('/api/auth/github/start', async (_req, reply) => {
    const state = randomBytes(32).toString('base64url');
    reply.setCookie(names.state, state, { ...options, signed: true, maxAge: STATE_MAX_AGE_S });
    // No `scope`: GitHub grants read-only public profile access, which is all Ship needs.
    const url = new URL('https://github.com/login/oauth/authorize');
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state }).toString();
    return reply.redirect(url.href);
  });

  app.get<{ Querystring: Record<string, unknown> }>('/api/auth/github/callback', async (req, reply) => {
    const expected = unsigned(req, names.state);
    reply.clearCookie(names.state, options);
    const { code, state } = req.query;
    const stateOk =
      expected !== null && typeof state === 'string' && timingSafeEqual(sha256(state), sha256(expected));
    if (!stateOk || typeof code !== 'string' || !code) return reply.redirect('/?github=failed');

    let user: GitHubUser | null = null;
    try {
      user = await ship.github.identify(clientId, clientSecret, code.slice(0, 200), redirectUri);
    } catch (err) {
      req.log.warn({ err }, 'GitHub OAuth failed');
    }
    if (!user) return reply.redirect('/?github=failed');

    const maxAge = SESSION_DAYS * 86_400;
    const session = JSON.stringify({ ...user, exp: Date.now() + maxAge * 1000 });
    reply.setCookie(names.session, session, { ...options, signed: true, maxAge });
    return reply.redirect('/?github=connected');
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    reply.clearCookie(names.session, options);
    return reply.code(204).send();
  });

  app.get('/api/github/repos', async (req): Promise<GitHubReposResponse> => {
    const user = readSession(config, req);
    if (!user) throw new ApiError('NOT_CONNECTED');
    return { login: user.login, repos: await ship.github.listUserRepos(user.login) };
  });
}
