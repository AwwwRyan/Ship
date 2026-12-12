// Dev only (DEV_SERVE_SITES): serves SITES_DIR/<label> for Host <label>.<SITES_DOMAIN>, the way
// the Caddy sites block does in production (INFRA): same headers, same try_files, departed on a miss.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from './config.js';
import { isValidLabel } from './names.js';
import { insideBase } from './paths.js';

export const SITE_HEADERS = {
  'x-robots-tag': 'noindex, nofollow',
  'content-security-policy': 'sandbox allow-scripts allow-popups',
  'access-control-allow-origin': '*',
  'x-content-type-options': 'nosniff',
};

// Content types for the SPEC 13 allowlist; nothing else is ever published.
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
};

const DEPARTED_DIR = join(import.meta.dirname, '../../departed');

async function fileAt(base: string, rel: string): Promise<string | null> {
  const path = join(base, rel);
  if (!insideBase(base, path)) return null;
  try {
    const s = await stat(path);
    if (s.isFile()) return path;
    if (s.isDirectory()) return fileAt(base, join(rel, 'index.html'));
  } catch {
    // missing, or a name the filesystem refuses
  }
  return null;
}

function sendFile(reply: FastifyReply, path: string, code = 200) {
  return reply
    .code(code)
    .type(TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream')
    .send(createReadStream(path));
}

export function devSites(app: FastifyInstance, config: Config) {
  const suffix = `.${config.sitesDomain}`;
  // Registered first, so site requests never reach the API's hooks or routes.
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
    if (!host.endsWith(suffix)) return;
    const label = host.slice(0, -suffix.length);
    reply.headers(SITE_HEADERS);
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply.code(405).send();

    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      return reply.code(400).send();
    }
    // Caddy's handle_errors 404: the departed page's fonts with 200, every other path the page with 404.
    const departed = async () => {
      const asset = path.startsWith('/_departed/') ? await fileAt(DEPARTED_DIR, `.${path}`) : null;
      return asset ? sendFile(reply, asset) : sendFile(reply, join(DEPARTED_DIR, 'index.html'), 404);
    };

    const site = join(config.sitesDir, label);
    const exists = isValidLabel(label) && (await stat(site).then((s) => s.isDirectory(), () => false));
    if (!exists) return departed();
    // try_files {path} {path}/ /index.html
    const file = (await fileAt(site, `.${path}`)) ?? (await fileAt(site, 'index.html'));
    return file ? sendFile(reply, file) : departed();
  });
}
