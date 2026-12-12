import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import {
  DEMO_REPO,
  parseRepoUrl,
  REPO_MAX_KB,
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
import { ID_PATTERN, isValidBranch, newLabel, normalizeRoot, projectName } from '../names.js';
import { endDeployment } from '../pipeline/expire.js';
import { precheckZip } from '../pipeline/extract.js';
import { formatSourceRef, parseSourceRef, type RepoSource } from '../pipeline/fetch.js';
import type { Ship } from '../server.js';
import { readSession } from './auth.js';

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
  const repo = row.source_type === 'zip' ? null : parseSourceRef(row.source_ref);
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
    origin: repo ? `${repo.owner}/${repo.repo}` : row.source_ref,
    branch: repo?.branch ?? null,
    root: repo?.root ?? '/',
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

/** Short enough to echo in an error message. */
const echo = (text: string) => text.slice(0, 100);

/**
 * SPEC 3.1/3.2 and design doc section 6: the JSON body as a repo source, or the refusal.
 * A `github` source names one of the connected account's repos; the owner is always the session's login.
 */
export function readRepoSource(body: unknown, login: string | null): { type: 'repo' | 'github'; source: RepoSource } {
  const source = (body as { source?: unknown } | null)?.source as Record<string, unknown> | undefined;
  const text = (key: string) => (typeof source?.[key] === 'string' ? (source[key] as string).trim() : '');
  let ref: ReturnType<typeof parseRepoUrl> = null;
  if (source?.type === 'repo') ref = parseRepoUrl(text('url').slice(0, 500));
  else if (source?.type === 'github') {
    if (!login) throw new ApiError('NOT_CONNECTED');
    // The repo URL parser checks the name; a name carrying `/tree/<branch>` is refused, not read as a branch.
    ref = parseRepoUrl(`github.com/${login}/${text('repo').slice(0, 100)}`);
    if (ref?.branch !== null) ref = null;
  }
  if (!ref) throw new ApiError('BAD_REPO_URL');
  const branch = text('branch') || ref.branch;
  if (branch !== null && !isValidBranch(branch)) throw new ApiError('BRANCH_NOT_FOUND', { branch: echo(branch) });
  const root = normalizeRoot(text('root'));
  if (!root) throw new ApiError('ROOT_NOT_FOUND', { folder: echo(text('root')) });
  return { type: source?.type === 'github' ? 'github' : 'repo', source: { owner: ref.owner, repo: ref.repo, branch, root } };
}

/** Design doc section 2: the demo repo on its default branch and root. */
const isDemo = (s: RepoSource) =>
  s.owner.toLowerCase() === DEMO_REPO.owner.toLowerCase() &&
  s.repo.toLowerCase() === DEMO_REPO.repo.toLowerCase() &&
  s.branch === null &&
  s.root === '/';

export async function deploymentRoutes(app: FastifyInstance, { ship }: { ship: Ship }) {
  const { db, config } = ship;

  /** A fresh id and label; creating its build folder claims the id, the database check covers ended rows. */
  const claimLabel = (project: string) =>
    newLabel(project, (candidate) => {
      if (db.prepare('SELECT 1 FROM deployments WHERE id = ?').get(candidate)) return false;
      try {
        mkdirSync(join(config.buildsDir, candidate));
        return true;
      } catch {
        return false;
      }
    });

  // Repo URL and GitHub sources (SPEC 3.1, 3.2). Refusals create no row and use no build attempt (design doc section 1).
  app.post(
    '/api/deployments',
    { config: { rateLimit: { max: 10, timeWindow: 60_000 } } },
    async (req, reply): Promise<CreateDeploymentResponse> => {
      const person = ship.person(req);
      const { type, source } = readRepoSource(req.body, readSession(config, req)?.login ?? null);
      const demo = isDemo(source);
      const kind = demo ? 'demo' : 'new';
      checkLimits(db, person, Date.now(), ship.freeDisk(), kind);

      // D4: the demo repo skips the lookups, so it works even when the token or quota doesn't.
      if (!demo) {
        const info = await ship.github.getRepo(source.owner, source.repo);
        if (!info) throw new ApiError('REPO_NOT_FOUND');
        if (info.size > REPO_MAX_KB) throw new ApiError('REPO_TOO_LARGE');
        if (source.branch === null) source.branch = info.defaultBranch;
        else if (!(await ship.github.hasBranch(source.owner, source.repo, source.branch)))
          throw new ApiError('BRANCH_NOT_FOUND', { branch: source.branch });
      }

      const { id, label } = claimLabel(projectName(source.repo, true)!);
      try {
        const manageToken = randomBytes(32).toString('base64url');
        admit(
          db,
          person,
          { id, label, sourceType: type, sourceRef: formatSourceRef(source), manageTokenHash: sha256(manageToken).toString('hex') },
          Date.now(),
          ship.freeDisk(),
          kind,
        );
        ship.queue.push(id, demo);
        reply.code(201);
        return { id, label, manageToken, status: 'queued' };
      } catch (err) {
        await rm(join(config.buildsDir, id), { recursive: true, force: true });
        throw err;
      }
    },
  );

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

        const { id, label } = claimLabel(project);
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

  /** The row, if the request carries its manage token (SPEC 10); FORBIDDEN otherwise. */
  const owned = (req: FastifyRequest<{ Params: { id: string } }>) => {
    const row = findRow(ship, req.params.id);
    const token = req.headers['x-manage-token'];
    const given = sha256(typeof token === 'string' ? token : '');
    if (!timingSafeEqual(given, Buffer.from(row.manage_token_hash, 'hex'))) throw new ApiError('FORBIDDEN');
    return row;
  };

  // Scuttle (SPEC 10): frees the slot and deletes the files at once. Already ended: unchanged (200).
  app.delete<{ Params: { id: string } }>('/api/deployments/:id', async (req): Promise<PublicDeployment> => {
    const row = owned(req);
    await endDeployment(ship, row.id, 'scuttled');
    return toPublic(ship, findRow(ship, row.id));
  });

  // Redeploy in place (section 4.1, Q5): fetch the same repo again; the old version stays live and
  // the expiry doesn't move. Uses a build attempt but no new slot.
  app.post<{ Params: { id: string } }>(
    '/api/deployments/:id/redeploy',
    { config: { rateLimit: { max: 10, timeWindow: 60_000 } } },
    async (req): Promise<PublicDeployment> => {
      const row = owned(req);
      if (row.source_type === 'zip') throw new ApiError('REDEPLOY_ZIP');
      if (row.live_at === null || row.ended_at !== null) throw new ApiError('NOT_LIVE');
      // Already redeploying (maybe from another network, which the person check below wouldn't see).
      if (row.status !== 'live') throw new ApiError('BUILD_IN_FLIGHT', {}, { id: row.id });
      const person = ship.person(req);
      checkLimits(db, person, Date.now(), ship.freeDisk(), 'redeploy');

      db.transaction(() => {
        const now = Date.now();
        checkLimits(db, person, now, ship.freeDisk(), 'redeploy');
        const queued = db
          .prepare(
            `UPDATE deployments SET status = 'queued', error_code = NULL, error_message = NULL
             WHERE id = ? AND status = 'live' AND ended_at IS NULL`,
          )
          .run(row.id).changes;
        if (!queued) throw new ApiError('NOT_LIVE');
        db.prepare(
          `INSERT INTO build_attempts (deployment_id, owner_ip_hash, owner_github_id, started_at)
           VALUES (@id, @ipHash, @githubId, @now)`,
        ).run({ id: row.id, ...person, now });
        db.prepare('DELETE FROM build_logs WHERE deployment_id = ?').run(row.id);
      }).immediate();

      mkdirSync(join(config.buildsDir, row.id), { recursive: true });
      ship.logbus.reset(row.id);
      ship.queue.push(row.id, isDemo(parseSourceRef(row.source_ref)));
      return toPublic(ship, findRow(ship, row.id));
    },
  );
}
