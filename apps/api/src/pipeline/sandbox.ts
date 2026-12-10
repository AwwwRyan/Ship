// The build sandbox (design doc section 5, ARCHITECTURE 7). Every container is started with
// spawn('docker', args): no shell, and the only outside value in a flag is the validated id.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, readdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { BUILD_CPUS, BUILD_MEMORY, BUILD_MEMORY_SWAP, BUILD_PIDS_LIMIT } from '@ship/shared';
import { ID_PATTERN } from '../names.js';

// DECISIONS, M4: glibc image; never pulled at build time (--pull never), pulled once in INFRA.
export const BUILD_IMAGE =
  'node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8';
const CLEANUP_TIMEOUT_MS = 60_000;

export type ContainerStep = 'install' | 'build' | 'release' | 'cleanup';

export interface SandboxOptions {
  /** Absolute path of BUILDS_DIR/<id>/src, mounted at /work. */
  src: string;
  uid: number;
  gid: number;
  /** release: the detected output folder. */
  outDir?: 'dist' | 'build';
}

const containerName = (id: string) => {
  if (!ID_PATTERN.test(id)) throw new Error(`invalid deployment id: ${JSON.stringify(id)}`);
  return `ship-build-${id}`;
};

function command(step: ContainerStep, o: SandboxOptions): string[] {
  switch (step) {
    case 'install':
      return ['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'];
    case 'build':
      return ['npm', 'run', 'build'];
    case 'release':
      if (o.outDir !== 'dist' && o.outDir !== 'build') throw new Error('release needs outDir dist or build');
      return ['chmod', '-R', 'a+rX', `/work/${o.outDir}`];
    case 'cleanup':
      return ['find', '/work', '-mindepth', '1', '-delete'];
  }
}

/** The full `docker run` argument array for one container step. */
export function dockerRunArgs(id: string, step: ContainerStep, o: SandboxOptions): string[] {
  const name = containerName(id);
  // src comes from config + id; a comma or quote would break --mount's CSV fields.
  if (!isAbsolute(o.src) || /[,"]/.test(o.src)) throw new Error(`invalid mount source: ${o.src}`);
  if (!Number.isInteger(o.uid) || !Number.isInteger(o.gid)) throw new Error('BUILD_UID and BUILD_GID must be integers');
  return [
    'run', '--rm', '--name', name, '--pull', 'never',
    '--network', step === 'install' ? 'bridge' : 'none',
    '--memory', BUILD_MEMORY, '--memory-swap', BUILD_MEMORY_SWAP,
    '--cpus', BUILD_CPUS, '--pids-limit', String(BUILD_PIDS_LIMIT),
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--read-only', '--tmpfs', '/tmp:rw,size=64m',
    '--user', `${o.uid}:${o.gid}`,
    '-e', 'HOME=/tmp', '-e', 'npm_config_cache=/work/.npm-cache', '-e', 'npm_config_update_notifier=false',
    // Belt and braces with extraction dropping .npmrc: env beats any project config.
    '-e', 'npm_config_registry=https://registry.npmjs.org/',
    '--mount', `type=bind,source=${o.src},target=/work`, '-w', '/work',
    BUILD_IMAGE,
    ...command(step, o),
  ];
}

/** Runs the docker CLI to completion; stdout collected (small outputs only). */
function docker(args: string[]): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let stdout = '';
    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout }));
  });
}

/** `docker rm -f`, which returns once the container is gone. */
export async function removeContainer(id: string): Promise<void> {
  await docker(['rm', '-f', containerName(id)]).catch(() => {});
}

/**
 * Runs one container. On abort the docker CLI child is killed and the container removed
 * before this resolves, so nothing outlives the step. Returns the exit code (null if killed).
 */
export async function runContainer(
  id: string,
  args: string[],
  signal: AbortSignal,
  out: { stdout: (chunk: Buffer) => void; stderr: (chunk: Buffer) => void },
): Promise<number | null> {
  if (signal.aborted) return null;
  const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', out.stdout);
  child.stderr.on('data', out.stderr);
  const kill = () => child.kill();
  signal.addEventListener('abort', kill, { once: true });
  try {
    return await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('close', resolve);
    });
  } finally {
    signal.removeEventListener('abort', kill);
    if (signal.aborted) await removeContainer(id);
  }
}

/** Folders 0777, files 0644, so the container user (who owns nothing here) can write. */
export async function openForContainer(dir: string): Promise<void> {
  await chmod(dir, 0o777);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await openForContainer(path);
    else if (entry.isFile()) await chmod(path, 0o644);
  }
}

/**
 * Empties BUILDS_DIR/<id>/src as the container user, who owns what the build wrote; the
 * API can then remove the folder. Errors are left to the caller's rm to surface.
 */
export async function cleanupContainer(id: string, o: Omit<SandboxOptions, 'outDir'>): Promise<void> {
  if (!existsSync(o.src)) return;
  const ignore = () => {};
  await runContainer(id, dockerRunArgs(id, 'cleanup', o), AbortSignal.timeout(CLEANUP_TIMEOUT_MS), {
    stdout: ignore,
    stderr: ignore,
  }).catch(ignore);
}

/** Removes every leftover `ship-build-*` container (boot). Quietly does nothing without Docker. */
export async function removeLeftoverContainers(): Promise<void> {
  const ps = await docker(['ps', '-aq', '--filter', 'name=ship-build-']).catch(() => null);
  const ids = ps?.code === 0 ? ps.stdout.split(/\s+/).filter((s) => /^[0-9a-f]+$/.test(s)) : [];
  if (ids.length) await docker(['rm', '-f', ...ids]).catch(() => {});
}
