// Startup configuration (design doc section 13).
import { resolve } from 'node:path';

export type Config = ReturnType<typeof loadConfig>;

const REQUIRED_IN_PRODUCTION = [
  'DATA_DIR',
  'SITES_DIR',
  'BUILDS_DIR',
  'BASE_DOMAIN',
  'BUILD_MIN_AVAILABLE_MB',
  'APP_ORIGIN',
  'IP_HASH_SECRET',
  'SESSION_SECRET',
  'ADMIN_TOKEN',
  'GITHUB_TOKEN',
] as const;

const SECRETS = ['IP_HASH_SECRET', 'SESSION_SECRET', 'ADMIN_TOKEN'] as const;
const SECRET_MIN_LENGTH = 32;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const production = env.NODE_ENV === 'production';

  if (production) {
    const missing = REQUIRED_IN_PRODUCTION.filter((name) => !env[name]);
    if (missing.length)
      throw new Error(`Missing required env vars: ${missing.join(', ')}`);
    if (env.DEV_SERVE_SITES)
      throw new Error('DEV_SERVE_SITES must be unset in production');
    const short = SECRETS.filter((name) => env[name]!.length < SECRET_MIN_LENGTH);
    if (short.length)
      throw new Error(`Secrets need ${SECRET_MIN_LENGTH}+ characters: ${short.join(', ')}`);
  }

  // In production every required var is set (checked above), so the dev default never applies.
  const get = (name: string, devDefault: string) => env[name] || devDefault;
  const optional = (name: string) => env[name] || undefined;
  const baseDomain = get('BASE_DOMAIN', 'ship.localhost');

  return {
    production,
    port: Number(get('PORT', '3001')),
    host: get('HOST', '127.0.0.1'),
    dataDir: resolve(get('DATA_DIR', './.data/data')),
    sitesDir: resolve(get('SITES_DIR', './.data/sites')),
    buildsDir: resolve(get('BUILDS_DIR', './.data/builds')),
    baseDomain,
    sitesDomain: get('SITES_DOMAIN', baseDomain),
    // Memory wait before each build is Linux only (D19).
    buildMinAvailableMb: production
      ? Number(env.BUILD_MIN_AVAILABLE_MB)
      : undefined,
    appOrigin: get('APP_ORIGIN', 'http://localhost:5173'),
    ipHashSecret: get('IP_HASH_SECRET', 'dev-only-ip-hash-secret'),
    sessionSecret: get(
      'SESSION_SECRET',
      'dev-only-session-secret-at-least-32-chars',
    ),
    adminToken: optional('ADMIN_TOKEN'),
    githubToken: optional('GITHUB_TOKEN'),
    githubClientId: optional('GITHUB_CLIENT_ID'),
    githubClientSecret: optional('GITHUB_CLIENT_SECRET'),
    buildUid: Number(get('BUILD_UID', '10001')),
    buildGid: Number(get('BUILD_GID', '10001')),
    devServeSites: !production && get('DEV_SERVE_SITES', 'true') === 'true',
    // The expiry job's period (section 9); e2e runs shorten it to see a real departure.
    expiryIntervalMs: Number(get('EXPIRY_INTERVAL_MS', '300000')),
  };
}
