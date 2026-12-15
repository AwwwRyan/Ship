// Every limit from SPEC.md, in one place.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MB = 1024 * 1024;

// SPEC 5
export const LIVE_SITES_PER_PERSON = 3;
export const BUILD_ATTEMPTS_PER_PERSON = 10;
export const BUILD_ATTEMPT_WINDOW_MS = 24 * HOUR;
export const BUILDS_IN_FLIGHT_PER_PERSON = 1;
export const GLOBAL_LIVE_CAP = 40; // raised from 25 after the M10 measurements
// Demo deploys may go this far past the cap, and skip the waiting-queue cap (M9, Q8/D13).
export const DEMO_EXTRA_SLOTS = 10;
export const QUEUE_RUNNING = 1;
export const QUEUE_WAITING_MAX = 5;
export const QUEUE_WAIT_PER_POSITION_MS = 2 * MINUTE;
export const BUILD_TIMEOUT_MS = 5 * MINUTE;
export const BUILD_MEMORY_WAIT_MAX_MS = 3 * MINUTE; // D19, confirmed in M10
export const BUILD_MEMORY = '512m';
export const BUILD_MEMORY_SWAP = '1536m';
export const BUILD_CPUS = '1';
export const BUILD_PIDS_LIMIT = 256;
export const ZIP_MAX_BYTES = 10 * MB;
export const ZIP_MAX_UNCOMPRESSED_BYTES = 50 * MB;
export const SOURCE_MAX_FILES = 500;
export const REPO_MAX_KB = 100 * 1024; // GitHub reports repo size in KB
export const REPO_MAX_DOWNLOAD_BYTES = 100 * MB; // the compressed tarball
export const OUTPUT_MAX_BYTES = 20 * MB;
export const OUTPUT_MAX_FILES = 200;
export const SITE_LIFETIME_MS = 24 * HOUR;
export const ENDED_KEPT_MS = 7 * 24 * HOUR; // records and logs purged after this
export const DISK_MIN_FREE_BYTES = 2 * 1024 * MB; // D16
export const FINAL_HOUR_MS = HOUR;

// Logs (design doc section 7)
export const LOG_MAX_LINES = 2_000;
export const LOG_LINE_MAX_CHARS = 500;

// SPEC 6
export const PROJECT_MAX_CHARS = 40;
export const LABEL_MAX_CHARS = 63;
export const LABEL_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;
export const ID_LENGTH = 4;
export const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // a-z0-9 minus 0 o 1 l i
export const FALLBACK_PROJECT_NAME = 'site';

export const RESERVED_NAMES: readonly string[] = [
  'www',
  'api',
  'admin',
  'app',
  'ship',
  'mail',
  'static',
  'assets',
  'cdn',
  'status',
  'docs',
  'login',
  'auth',
  'account',
  'dashboard',
];

export const BLOCKED_WORDS: readonly string[] = [
  'paypal',
  'google',
  'apple',
  'microsoft',
  'amazon',
  'aws',
  'github',
  'facebook',
  'meta',
  'instagram',
  'whatsapp',
  'netflix',
  'bank',
  'wallet',
  'crypto',
  'binance',
  'coinbase',
  'metamask',
  'login',
  'signin',
  'verify',
  'secure',
  'support',
  'password',
];

// SPEC 13
export const ALLOWED_OUTPUT_EXTENSIONS: readonly string[] = [
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.map',
  '.txt',
  '.xml',
  '.webmanifest',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.mp4',
  '.webm',
  '.mp3',
  '.wav',
  '.pdf',
];

// SPEC 3.1; matched case-insensitively, default branch, root "/" (design doc section 2)
export const DEMO_REPO = {
  owner: 'AwwwRyan',
  repo: 'ship-demo',
  url: 'github.com/AwwwRyan/ship-demo',
} as const;
