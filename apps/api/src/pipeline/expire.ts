// Boot reconciliation (design doc section 9). The 5-minute expiry job comes in M8;
// leftover containers and cleanup containers in M4.
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { message } from '@ship/shared';
import type { Db } from '../db.js';

/**
 * Before listening: rows a restart interrupted end as INTERRUPTED (a redeploy returns to
 * live), SITES_DIR is reconciled with the database (D17), and BUILDS_DIR is emptied.
 */
export async function boot(db: Db, sitesDir: string, buildsDir: string, now = Date.now()) {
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
  await rm(buildsDir, { recursive: true, force: true });
  await mkdir(buildsDir, { recursive: true });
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
