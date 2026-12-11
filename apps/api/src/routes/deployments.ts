import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import {
  ZIP_MAX_BYTES,
  type CreateDeploymentResponse,
  type ErrorCode,
  type Framework,
  type PublicDeployment,
  type SourceType,
  type Status,
  type Step,
} from '@ship/shared';
import { ApiError } from '../errors.js';
import { admit, checkLimits } from '../limits.js';
import { ID_PATTERN, newLabel, projectName } from '../names.js';
import { precheckZip } from '../pipeline/extract.js';
import type { Ship } from '../server.js';

export interface DeploymentRow {
  id: string;
  label: string;
  source_type: SourceType;
  source_ref: string;
  framework: Framework | null;
  status: Status;
  error_code: ErrorCode | null;
  error_message: string | null;
  manage_token_hash: string;
  created_at: number;
  live_at: number | null;
  expires_at: number | null;
  ended_at: number | null;
}

const STEP_OF: Partial<Record<Status, Step>> = {
  fetching: 'fetch',
  installing: 'install',
  building: 'build',
  publishing: 'publish',
};

export const sha256 = (text: string) => createHash('sha256').update(text).digest();

export function toPublic(ship: Ship, row: DeploymentRow): PublicDeployment {
  // The failing step is the step of the last log line.
  const last = row.error_code
    ? (ship.db.prepare('SELECT step FROM build_logs WHERE deployment_id = ? ORDER BY seq DESC LIMIT 1').get(row.id) as
        | { step: Step }
        | undefined)
    : undefined;
  return {
    id: row.id,
    label: row.label,
    url: ship.siteUrl(row.label),
    sourceType: row.source_type,
    origin: row.source_ref,
    branch: null,
    root: '/',
    framework: row.framework,
    status: row.status,
    step: STEP_OF[row.status] ?? null,
    queuePosition: ship.queue.position(row.id),
    error: row.error_code ? { code: row.error_code, message: row.error_message!, step: last?.step ?? null } : null,
    createdAt: row.created_at,
    liveAt: row.live_at,
    expiresAt: row.expires_at,
    endedAt: row.ended_at,
  };
}

export function findRow(ship: Ship, id: string): DeploymentRow {
  const row = ID_PATTERN.test(id)
    ? (ship.db.prepare('SELECT * FROM deployments WHERE id = ?').get(id) as DeploymentRow | undefined)
    : undefined;
  if (!row) throw new ApiError('NOT_FOUND');
  return row;
}

/** Multipart parse errors (FST_*) mean the upload isn't a form Ship accepts. */
function asZipError(err: unknown): unknown {
  const code = (err as { code?: unknown }).code;
  return !(err instanceof ApiError) && typeof code === 'string' && code.startsWith('FST_') ? new ApiError('ZIP_INVALID') : err;
}

/** The zip's own name, kept short; shown as text only. */
const zipName = (filename: string) => (filename.split(/[\\/]/).pop() || 'upload.zip').slice(0, 100);

export async function deploymentRoutes(app: FastifyInstance, { ship }: { ship: Ship }) {
  const { db, config } = ship;

  app.post(
    '/api/deployments/upload',
    { config: { rateLimit: { max: 10, timeWindow: 60_000 } } },
    async (req, reply): Promise<CreateDeploymentResponse> => {
      const person = ship.person(req);
      checkLimits(db, person, Date.now(), ship.freeDisk());

      let dir: string | undefined;
      try {
        const parts = req.parts({
          limits: { fileSize: ZIP_MAX_BYTES, files: 1, fields: 1, parts: 2, fieldSize: 1000 },
        })[Symbol.asyncIterator]();

        // The name field must come before the file (SPEC 3.3).
        const name = (await parts.next()).value;
        if (name?.type !== 'field' || name.fieldname !== 'name') throw new ApiError('ZIP_INVALID');
        const project = projectName(String(name.value), false);
        if (!project) throw new ApiError('NAME_NOT_ALLOWED');

        const file = (await parts.next()).value;
        if (file?.type !== 'file' || file.fieldname !== 'file') throw new ApiError('ZIP_INVALID');

        // Creating the upload folder claims the id; the database check covers ended rows.
        const { id, label } = newLabel(project, (candidate) => {
          if (db.prepare('SELECT 1 FROM deployments WHERE id = ?').get(candidate)) return false;
          try {
            mkdirSync(join(config.buildsDir, candidate));
            return true;
          } catch {
            return false;
          }
        });
        dir = join(config.buildsDir, id);
        await pipeline(file.file, createWriteStream(join(dir, 'upload.zip')));
        if (file.file.truncated) throw new ApiError('ZIP_TOO_LARGE');
        if (!(await parts.next()).done) throw new ApiError('ZIP_INVALID');
        await precheckZip(join(dir, 'upload.zip'));

        const manageToken = randomBytes(32).toString('base64url');
        admit(
          db,
          person,
          {
            id,
            label,
            sourceType: 'zip',
            sourceRef: zipName(file.filename),
            manageTokenHash: sha256(manageToken).toString('hex'),
          },
          Date.now(),
          ship.freeDisk(),
        );
        ship.queue.push(id);
        reply.code(201);
        return { id, label, manageToken, status: 'queued' };
      } catch (err) {
        if (dir) await rm(dir, { recursive: true, force: true });
        throw asZipError(err);
      }
    },
  );

  app.get<{ Params: { id: string } }>('/api/deployments/:id', async (req): Promise<PublicDeployment> =>
    toPublic(ship, findRow(ship, req.params.id)),
  );

  // Scuttle (SPEC 10): frees the slot and deletes the files at once.
  app.delete<{ Params: { id: string } }>('/api/deployments/:id', async (req): Promise<PublicDeployment> => {
    const row = findRow(ship, req.params.id);
    const token = req.headers['x-manage-token'];
    const given = sha256(typeof token === 'string' ? token : '');
    if (!timingSafeEqual(given, Buffer.from(row.manage_token_hash, 'hex'))) throw new ApiError('FORBIDDEN');

    if (row.ended_at === null) {
      const now = Date.now();
      db.prepare(`UPDATE deployments SET status = 'scuttled', ended_at = ? WHERE id = ? AND ended_at IS NULL`).run(now, row.id);
      // A queued job never runs; a running one sees ended_at and discards its build.
      if (ship.queue.remove(row.id)) {
        db.prepare(`UPDATE build_attempts SET finished_at = ?, outcome = 'cancelled' WHERE deployment_id = ? AND finished_at IS NULL`).run(now, row.id);
        await rm(join(config.buildsDir, row.id), { recursive: true, force: true });
      }
      if (row.live_at !== null) await rm(join(config.sitesDir, row.label), { recursive: true, force: true });
      ship.logbus.changed();
    }
    return toPublic(ship, findRow(ship, row.id));
  });
}
