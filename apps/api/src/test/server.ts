// Test helpers: a server on temp folders, multipart bodies, zips of fixture folders.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { InjectOptions } from 'fastify';
import { loadConfig, type Config } from '../config.js';
import { buildServer, type ServerOptions } from '../server.js';
import type { ZipEntry } from './makeZip.js';

export const APP_ORIGIN = 'http://localhost:5173';
export const FIXTURES = join(import.meta.dirname, '../../../../fixtures');

export async function testServer(config: Partial<Config> = {}, opts: ServerOptions = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ship-server-'));
  const full: Config = {
    ...loadConfig({}),
    dataDir: ':memory:',
    sitesDir: join(root, 'sites'),
    buildsDir: join(root, 'builds'),
    appOrigin: APP_ORIGIN,
    ...config,
  };
  const app = buildServer(full, { logger: false, freeDisk: () => 1e12, bootContainers: false, ...opts });
  // Fastify loads hundreds of modules lazily on first ready; do it here, not inside a test's timeout.
  await app.ready();
  return {
    app,
    config: full,
    close: async () => {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

type Part = { name: string; value: string } | { name: string; filename: string; data: Buffer };

export function multipart(parts: Part[]): Pick<InjectOptions, 'payload' | 'headers'> {
  const boundary = '----ship-test-boundary';
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const disposition =
      'filename' in part
        ? `form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: application/zip`
        : `form-data; name="${part.name}"`;
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disposition}\r\n\r\n`));
    chunks.push('filename' in part ? part.data : Buffer.from(part.value));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

/** Every file in a fixture folder, under one top-level folder like a zip made by an OS. */
export function fixtureEntries(name: string): ZipEntry[] {
  const dir = join(FIXTURES, name);
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => {
      const path = join(e.parentPath, e.name);
      return { name: `${name}/${relative(dir, path).replace(/\\/g, '/')}`, data: readFileSync(path) };
    });
}
