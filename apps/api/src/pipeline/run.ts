// One deployment through the pipeline (design doc section 4).
import { lstat, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { BUILD_TIMEOUT_MS, SITE_LIFETIME_MS, type Status, type Step } from '@ship/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config.js';
import type { Db } from '../db.js';
import { ApiError } from '../errors.js';
import type { LogBus } from '../logbus.js';
import { detect } from './detect.js';
import { extractZip, precheckZip } from './extract.js';
import { extractTarball, parseSourceRef } from './fetch.js';
import type { GitHub } from '../github.js';
import { badgeTag, publish, validateOutput } from './publish.js';
import { cleanupContainer, dockerRunArgs, openForContainer, runContainer, type ContainerStep } from './sandbox.js';

export interface RunContext {
  config: Config;
  db: Db;
  logbus: LogBus;
  log: FastifyBaseLogger;
  siteUrl: (label: string) => string;
  github: GitHub;
}

interface Row {
  label: string;
  source_type: string;
  source_ref: string;
  live_at: number | null;
  expires_at: number | null;
  ended_at: number | null;
}

const kb = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`;

/**
 * `lowMemory`: the D19 memory wait ran out; fail with LOW_MEMORY through the usual failure path.
 * A row that has been live is a redeploy (section 4.1): the old site keeps serving until the new
 * one replaces it, the expiry doesn't move, and a failure returns the row to live.
 */
// The running build's deadline, so a scuttle can stop its container now instead of at the deadline.
const running = new Map<string, AbortController>();
const ENDED = Symbol('ended');

/** Stops `id`'s build if it is running; its run then ends as cancelled. */
export function stopBuild(id: string) {
  running.get(id)?.abort(ENDED);
}

export async function runDeployment(ctx: RunContext, id: string, lowMemory = false): Promise<void> {
  const { db, config, logbus } = ctx;
  const read = () =>
    db.prepare('SELECT label, source_type, source_ref, live_at, expires_at, ended_at FROM deployments WHERE id = ?').get(id) as
      | Row
      | undefined;
  const row = read();
  if (!row || row.ended_at !== null) return;
  const redeploy = row.live_at !== null;

  // Every write is guarded by ended_at, so a scuttle during the run always wins.
  const setStatus = (status: Status) => {
    db.prepare('UPDATE deployments SET status = ? WHERE id = ? AND ended_at IS NULL').run(status, id);
    logbus.changed();
  };
  let step: Step = 'fetch';
  const log = (text: string) => logbus.write(id, step, text);
  const work = join(config.buildsDir, id);
  const src = join(work, 'src');
  const sandbox = { src, uid: config.buildUid, gid: config.buildGid };
  let outcome = 'failed';
  let containers = false;
  // One 5-minute deadline from leaving the queue; container steps take its signal.
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), BUILD_TIMEOUT_MS);
  running.set(id, deadline);

  const container = async (name: ContainerStep, extra: { outDir?: 'dist' | 'build' } = {}) => {
    if (deadline.signal.aborted) throw new ApiError('TIMEOUT');
    containers = true;
    const stdout = logbus.lines(id, step);
    // The docker CLI's own errors carry host paths and daemon details; the build's stderr stays.
    const stderr = logbus.lines(id, step, (line) => (line.startsWith('docker: ') ? "The container couldn't start." : line));
    const long = name === 'install' || name === 'build';
    if (long) log(name === 'install' ? 'npm ci --ignore-scripts' : 'npm run build · network none');
    const beat = long ? logbus.heartbeat(id, step, name === 'install' ? 'installing' : 'building') : null;
    let code: number | null;
    try {
      code = await runContainer(id, dockerRunArgs(id, name, { ...sandbox, ...extra }), deadline.signal, {
        stdout: (chunk) => {
          beat?.touch();
          stdout.write(chunk);
        },
        stderr: (chunk) => {
          beat?.touch();
          stderr.write(chunk);
        },
      });
    } finally {
      beat?.stop();
      stdout.end();
      stderr.end();
    }
    if (deadline.signal.aborted) throw new ApiError('TIMEOUT');
    if (code !== 0) throw new ApiError('BUILD_FAILED', { step });
  };

  try {
    if (lowMemory) throw new ApiError('LOW_MEMORY');
    setStatus('fetching');
    let unpacked;
    if (row.source_type === 'zip') {
      log(`Unpacking ${row.source_ref}`);
      const zip = join(work, 'upload.zip');
      const { prefix } = await precheckZip(zip);
      unpacked = await extractZip(zip, src, prefix);
    } else {
      const { owner, repo, branch, root } = parseSourceRef(row.source_ref);
      log(`Fetching ${owner}/${repo}@${branch ?? 'default branch'}${root === '/' ? '' : `, folder ${root}`}`);
      unpacked = await extractTarball(await ctx.github.tarball(owner, repo, branch, deadline.signal), src, root);
    }
    log(`Unpacked ${unpacked.files} ${unpacked.files === 1 ? 'file' : 'files'} (${kb(unpacked.bytes)})`);
    if (unpacked.removed.length)
      log(`Removed ${unpacked.removed.join(', ')}: Ship installs from the npm registry only`);

    step = 'detect';
    const found = await detect(src, log);
    db.prepare('UPDATE deployments SET framework = ? WHERE id = ?').run(found.framework, id);
    logbus.changed();
    const out = found.outDir ? join(src, found.outDir) : src;

    if (found.outDir) {
      await openForContainer(src);
      step = 'install';
      setStatus('installing');
      await container('install');
      step = 'build';
      setStatus('building');
      await container('build');
      step = 'validate';
      // No output folder, or a symlink in its place: validateOutput says which, without a release.
      const root = await lstat(out).catch(() => null);
      // uid BUILD_UID wrote the output, maybe 0600; make it readable to the API first.
      if (root?.isDirectory()) await container('release', { outDir: found.outDir });
    }

    step = 'validate';
    setStatus('publishing');
    const files = await validateOutput(out, found.outDir ? 'built' : 'static', log);
    const bytes = files.reduce((sum, f) => sum + f.size, 0);
    log(`${files.length} files, ${kb(bytes)}`);

    step = 'badge';
    const liveAt = Date.now();
    // A redeploy keeps the original expiry (SPEC 5), and its badge says so.
    const expiresAt = redeploy ? row.expires_at! : liveAt + SITE_LIFETIME_MS;
    const badge = badgeTag(config.appOrigin, id, expiresAt);

    step = 'publish';
    const published = await publish({
      srcDir: out,
      files,
      sitesDir: config.sitesDir,
      id,
      label: row.label,
      badge,
      replace: redeploy,
      // Not scuttled, and (a redeploy) not past its expiry: a departed site never comes back.
      stillWanted: () => {
        const now = read();
        return now?.ended_at === null && (now.expires_at === null || now.expires_at > Date.now());
      },
    });
    const live =
      published &&
      db.transaction(() => {
        if (redeploy)
          return (
            db
              .prepare(
                `UPDATE deployments SET status = 'live', error_code = NULL, error_message = NULL, output_bytes = ?, file_count = ?
                 WHERE id = ? AND ended_at IS NULL`,
              )
              .run(bytes, files.length, id).changes > 0
          );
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
      // Scuttled or departed while publishing: the slot is already free, so the files must go too.
      if (published) await rm(join(config.sitesDir, row.label), { recursive: true, force: true });
      outcome = 'cancelled';
      log('The shipment ended before this build went live; nothing was published');
      // Expired but not yet departed: back to live as it was; the expiry job departs it.
      if (redeploy) db.prepare(`UPDATE deployments SET status = 'live' WHERE id = ? AND ended_at IS NULL`).run(id);
      logbus.changed();
      return;
    }
    outcome = 'live';
    log(`Live at ${ctx.siteUrl(row.label)}`);
    logbus.changed(); // after the last line: streams close on LIVE
  } catch (err) {
    if (deadline.signal.reason === ENDED) {
      outcome = 'cancelled';
      log('The shipment ended; the build was stopped');
      return;
    }
    // The deadline aborts a download mid-stream as a plain AbortError.
    const error =
      err instanceof ApiError ? err : deadline.signal.aborted ? new ApiError('TIMEOUT') : new ApiError('BUILD_FAILED', { step });
    if (!(err instanceof ApiError)) ctx.log.error({ err, id }, 'pipeline error');
    log(error.message);
    if (redeploy) {
      // The old version keeps serving; the label reads "Last redeploy failed at <step>".
      db.prepare(`UPDATE deployments SET status = 'live', error_code = ?, error_message = ? WHERE id = ? AND ended_at IS NULL`).run(
        error.code,
        error.message,
        id,
      );
    } else {
      // A refused Next.js app still shows what was detected in its Cargo field.
      db.prepare(
        `UPDATE deployments SET status = 'failed', error_code = ?, error_message = ?, ended_at = ?,
           framework = CASE WHEN ? = 'UNSUPPORTED_NEXT' THEN 'next' ELSE framework END
         WHERE id = ? AND ended_at IS NULL`,
      ).run(error.code, error.message, Date.now(), error.code, id);
    }
    logbus.changed();
  } finally {
    clearTimeout(timer);
    running.delete(id);
    // The build container's files belong to BUILD_UID; empty them as that user first.
    if (containers) await cleanupContainer(id, sandbox);
    await rm(work, { recursive: true, force: true }).catch((err: unknown) => ctx.log.error({ err, id }, 'cleanup failed'));
    db.prepare(`UPDATE build_attempts SET finished_at = ?, outcome = ? WHERE deployment_id = ? AND finished_at IS NULL`).run(
      Date.now(),
      outcome,
      id,
    );
    logbus.done(id);
  }
}
