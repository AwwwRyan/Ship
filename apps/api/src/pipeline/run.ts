// One deployment through the pipeline (design doc section 4). M3: zip sources, static sites only.
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { SITE_LIFETIME_MS, type Status, type Step } from '@ship/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { ApiError } from '../errors.js';
import type { LogBus } from '../logbus.js';
import { extractZip, precheckZip } from './extract.js';
import { badgeTag, publish, validateOutput } from './publish.js';

export interface RunContext {
  config: Config;
  db: Db;
  logbus: LogBus;
  log: FastifyBaseLogger;
  siteUrl: (label: string) => string;
}

interface Row {
  label: string;
  source_ref: string;
  ended_at: number | null;
}

const kb = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`;

/** `lowMemory`: the D19 memory wait ran out; fail with LOW_MEMORY through the usual failure path. */
export async function runDeployment(ctx: RunContext, id: string, lowMemory = false): Promise<void> {
  const { db, config, logbus } = ctx;
  const read = () => db.prepare('SELECT label, source_ref, ended_at FROM deployments WHERE id = ?').get(id) as Row | undefined;
  const row = read();
  if (!row || row.ended_at !== null) return;

  // Every write is guarded by ended_at, so a scuttle during the run always wins.
  const setStatus = (status: Status) =>
    db.prepare('UPDATE deployments SET status = ? WHERE id = ? AND ended_at IS NULL').run(status, id);
  let step: Step = 'fetch';
  const log = (text: string) => logbus.write(id, step, text);
  const work = join(config.buildsDir, id);
  let outcome = 'failed';

  try {
    if (lowMemory) throw new ApiError('LOW_MEMORY');
    setStatus('fetching');
    log(`Unpacking ${row.source_ref}`);
    const zip = join(work, 'upload.zip');
    const { prefix } = await precheckZip(zip);
    const src = join(work, 'src');
    const unpacked = await extractZip(zip, src, prefix);
    log(`Unpacked ${unpacked.files} files (${kb(unpacked.bytes)})`);

    step = 'detect';
    // shortcut: M3 serves any folder with an index.html as plain static; M4 adds detect.ts
    // (Next.js refused, Vite and CRA built) before this point.
    if (!existsSync(join(src, 'index.html'))) throw new ApiError('UNSUPPORTED');
    db.prepare(`UPDATE deployments SET framework = 'static' WHERE id = ?`).run(id);
    log('Plain static site: index.html at the root, nothing to build');

    step = 'validate';
    setStatus('publishing');
    const files = await validateOutput(src, 'static', log);
    const bytes = files.reduce((sum, f) => sum + f.size, 0);
    log(`${files.length} files, ${kb(bytes)}`);

    step = 'badge';
    const liveAt = Date.now();
    const expiresAt = liveAt + SITE_LIFETIME_MS;
    const badge = badgeTag(config.appOrigin, id, expiresAt);

    step = 'publish';
    const published = await publish({
      srcDir: src,
      files,
      sitesDir: config.sitesDir,
      id,
      label: row.label,
      badge,
      stillWanted: () => read()?.ended_at === null,
    });
    const live =
      published &&
      db.transaction(() => {
        const changed = db
          .prepare(
            `UPDATE deployments SET status = 'live', live_at = ?, expires_at = ?, output_bytes = ?, file_count = ?
             WHERE id = ? AND ended_at IS NULL`,
          )
          .run(liveAt, expiresAt, bytes, files.length, id).changes;
        if (changed) db.prepare(`UPDATE settings SET value = value + 1 WHERE key = 'total_shipped'`).run();
        return changed > 0;
      })();
    if (!live) {
      // Scuttled while publishing: the slot is already free, so the files must go too.
      if (published) await rm(join(config.sitesDir, row.label), { recursive: true, force: true });
      outcome = 'cancelled';
      log('Scuttled before going live; nothing was published');
      return;
    }
    outcome = 'live';
    log(`Live at ${ctx.siteUrl(row.label)}`);
  } catch (err) {
    const error = err instanceof ApiError ? err : new ApiError('BUILD_FAILED', { step });
    if (!(err instanceof ApiError)) ctx.log.error({ err, id }, 'pipeline error');
    log(error.message);
    db.prepare(
      `UPDATE deployments SET status = 'failed', error_code = ?, error_message = ?, ended_at = ?
       WHERE id = ? AND ended_at IS NULL`,
    ).run(error.code, error.message, Date.now(), id);
  } finally {
    await rm(work, { recursive: true, force: true }).catch((err: unknown) => ctx.log.error({ err, id }, 'cleanup failed'));
    db.prepare(`UPDATE build_attempts SET finished_at = ?, outcome = ? WHERE deployment_id = ? AND finished_at IS NULL`).run(
      Date.now(),
      outcome,
      id,
    );
    logbus.done(id);
  }
}
