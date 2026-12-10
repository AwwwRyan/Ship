// Boot reconciliation (design doc section 9). The 5-minute expiry job comes in M8.
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { message } from '@ship/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db.js';
import { ID_PATTERN } from '../names.js';
import { cleanupContainer, removeLeftoverContainers } from './sandbox.js';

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
  sandbox?: { uid: number; gid: number },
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
    if (name === 'lost+found') continue;
    if (sandbox && ID_PATTERN.test(name)) await cleanupContainer(name, { src: join(buildsDir, name, 'src'), ...sandbox });
    // E.g. Docker down at boot: the cleanup container didn't run and BUILD_UID's files stay.
    await rm(join(buildsDir, name), { recursive: true, force: true }).catch((err: unknown) =>
      log?.warn({ err, folder: name }, 'could not empty a leftover build folder'),
    );
  }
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
