// Lifecycle (design doc section 9): boot reconciliation, ending a deployment, and the expiry job.
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { BUILD_ATTEMPT_WINDOW_MS, ENDED_KEPT_MS, message } from '@ship/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db.js';
import { ID_PATTERN } from '../names.js';
import type { Ship } from '../server.js';
import { stopBuild } from './run.js';
import { cleanupContainer, removeLeftoverContainers } from './sandbox.js';

/** Temp folders (`.incoming-*`, `.old-*`, build folders) older than this are left over from a crash. */
export const SWEEP_AGE_MS = 10 * 60_000;
type Sandbox = { uid: number; gid: number };

/**
 * Before listening: rows a restart interrupted end as INTERRUPTED (a redeploy returns to
 * live), SITES_DIR is reconciled with the database (D17), and BUILDS_DIR is emptied.
 * With `sandbox`, leftover build containers are removed first and each build folder is
 * emptied by a cleanup container, since the container user owns what a build wrote.
 * A folder that can't be removed is logged and left, so the API still starts.
 */
export async function boot(
  db: Db,
  sitesDir: string,
  buildsDir: string,
  now = Date.now(),
  sandbox?: Sandbox,
  log?: Pick<FastifyBaseLogger, 'warn'>,
) {
  const interrupted = message('INTERRUPTED');
  db.transaction(() => {
    const busy = `status IN ('queued', 'fetching', 'installing', 'building', 'publishing') AND ended_at IS NULL`;
    db.prepare(
      `UPDATE deployments SET status = 'live', error_code = 'INTERRUPTED', error_message = ? WHERE ${busy} AND live_at IS NOT NULL`,
    ).run(interrupted);
    db.prepare(
      `UPDATE deployments SET status = 'failed', error_code = 'INTERRUPTED', error_message = ?, ended_at = ? WHERE ${busy}`,
    ).run(interrupted, now);
    db.prepare(`UPDATE build_attempts SET finished_at = ?, outcome = 'failed' WHERE finished_at IS NULL`).run(now);
  })();

  await reconcileSites(db, sitesDir);
  await mkdir(buildsDir, { recursive: true });
  if (sandbox) await removeLeftoverContainers();
  // Empty it but keep the folder: in production BUILDS_DIR is a mount point (INFRA 5).
  for (const name of await readdir(buildsDir)) {
    if (name !== 'lost+found') await removeBuildFolder(buildsDir, name, sandbox, log);
  }
}

/** With `sandbox`, a cleanup container empties what BUILD_UID wrote first. Logs a failure and carries on. */
async function removeBuildFolder(buildsDir: string, name: string, sandbox?: Sandbox, log?: Pick<FastifyBaseLogger, 'warn'>) {
  if (sandbox && ID_PATTERN.test(name)) await cleanupContainer(name, { src: join(buildsDir, name, 'src'), ...sandbox });
  // E.g. Docker down: the cleanup container didn't run and BUILD_UID's files stay.
  await rm(join(buildsDir, name), { recursive: true, force: true }).catch((err: unknown) =>
    log?.warn({ err, folder: name }, 'could not remove a build folder'),
  );
}

/**
 * A live row whose folder is missing gets its `.old-<id>-*` folder back (a crash between the
 * two redeploy renames); a label folder with no live row is deleted. Dot folders are left
 * for the expiry job's sweep.
 */
export async function reconcileSites(db: Db, sitesDir: string) {
  await mkdir(sitesDir, { recursive: true });
  const live = db
    .prepare('SELECT id, label FROM deployments WHERE live_at IS NOT NULL AND ended_at IS NULL')
    .all() as { id: string; label: string }[];
  const names = await readdir(sitesDir);
  const labels = new Set(live.map((r) => r.label));

  for (const { id, label } of live) {
    if (names.includes(label)) continue;
    const old = names.filter((n) => n.startsWith(`.old-${id}-`)).sort().at(-1);
    if (old) await rename(join(sitesDir, old), join(sitesDir, label));
  }
  for (const name of names) {
    if (!name.startsWith('.') && !labels.has(name)) await rm(join(sitesDir, name), { recursive: true, force: true });
  }
}

/**
 * Ends a deployment as `scuttled` (owner or admin) or `departed` (expiry): the slot frees at once.
 * A queued job leaves the queue and its attempt is cancelled; a running one is stopped (its
 * container killed) and ends as cancelled. Returns false when it had already ended.
 */
export async function endDeployment(ship: Ship, id: string, status: 'scuttled' | 'departed', now = Date.now()): Promise<boolean> {
  const { db, config } = ship;
  const row = db.prepare('SELECT label, live_at FROM deployments WHERE id = ?').get(id) as
    | { label: string; live_at: number | null }
    | undefined;
  if (!row) return false;
  const ended = db.prepare('UPDATE deployments SET status = ?, ended_at = ? WHERE id = ? AND ended_at IS NULL').run(status, now, id).changes;
  if (!ended) return false;
  stopBuild(id);
  if (ship.queue.remove(id)) {
    db.prepare(`UPDATE build_attempts SET finished_at = ?, outcome = 'cancelled' WHERE deployment_id = ? AND finished_at IS NULL`).run(now, id);
    await rm(join(config.buildsDir, id), { recursive: true, force: true });
  }
  if (row.live_at !== null) await rm(join(config.sitesDir, row.label), { recursive: true, force: true });
  ship.logbus.changed();
  return true;
}

/**
 * The expiry job, every 5 minutes and once at boot (section 9): depart expired sites, sweep
 * temp folders a crash left behind, purge rows ended 7 days ago and attempts older than 24 h.
 */
export async function runExpiry(ship: Ship, now = Date.now(), sandbox?: Sandbox) {
  const { db, config, queue, log } = ship;
  const expired = db
    .prepare('SELECT id FROM deployments WHERE live_at IS NOT NULL AND ended_at IS NULL AND expires_at <= ?')
    .all(now) as { id: string }[];
  for (const { id } of expired) if (await endDeployment(ship, id, 'departed', now)) log.info({ id }, 'departed');

  const old = async (path: string) => now - (await stat(path).then((s) => s.mtimeMs, () => now)) > SWEEP_AGE_MS;
  for (const name of await readdir(config.sitesDir)) {
    if (/^\.(incoming|old)-/.test(name) && (await old(join(config.sitesDir, name))))
      await rm(join(config.sitesDir, name), { recursive: true, force: true });
  }
  // Not the running job and not a queued one (a zip upload waits here for its turn).
  for (const name of await readdir(config.buildsDir)) {
    if (name === 'lost+found' || queue.running === name || queue.position(name) !== null) continue;
    if (await old(join(config.buildsDir, name))) await removeBuildFolder(config.buildsDir, name, sandbox, log);
  }

  db.transaction(() => {
    const since = now - ENDED_KEPT_MS;
    db.prepare('DELETE FROM build_logs WHERE deployment_id IN (SELECT id FROM deployments WHERE ended_at < ?)').run(since);
    db.prepare('DELETE FROM deployments WHERE ended_at < ?').run(since);
    db.prepare('DELETE FROM build_attempts WHERE started_at < ?').run(now - BUILD_ATTEMPT_WINDOW_MS);
  })();
}
