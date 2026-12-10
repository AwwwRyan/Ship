// Framework detection and the lockfile source check (design doc section 4 step 2, SPEC 4).
// Everything here reads the user's files as data: readFile + JSON.parse, never require.
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Framework } from '@ship/shared';
import { ApiError } from '../errors.js';

export interface Detected {
  framework: Framework;
  /** Output folder relative to the source root; '' for plain static. */
  outDir: '' | 'dist' | 'build';
}

const REGISTRY = 'https://registry.npmjs.org/';
// Bigger files are refused before JSON.parse, so one upload can't spike the API's memory.
const PACKAGE_JSON_MAX = 1024 * 1024;
const LOCKFILE_MAX = 10 * 1024 * 1024;

// Allowlist, not a blocklist: semver ranges and dist-tags, `npm:` aliases, and `$name` override references.
const RANGE = /^[\w.\-+^~<>=| *]*$/;
const ALIAS = /^npm:(@[\w.-]+\/)?[\w.-]+(@[\w.\-+^~<>=| *]*)?$/;
const OVERRIDE_REF = /^\$[\w@/.-]+$/;
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Log = (line: string) => void;

async function readJson(path: string, max: number, name: string, log: Log): Promise<Json> {
  if ((await stat(path)).size > max) {
    log(`${name} is bigger than ${max / 1024 / 1024} MB, so Ship can't check it`);
    throw new ApiError('BUILD_FAILED', { step: 'detect' });
  }
  try {
    // Windows editors often save a BOM, which npm accepts and JSON.parse doesn't.
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) as Json;
  } catch {
    log(`${name} isn't valid JSON`);
    throw new ApiError('BUILD_FAILED', { step: 'detect' });
  }
}

const isObject = (v: Json | undefined): v is { [key: string]: Json } =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const safeSpec = (spec: Json) => typeof spec === 'string' && (RANGE.test(spec) || ALIAS.test(spec));

/** The first dependency spec that isn't from the npm registry, or null. */
export function badSpec(pkg: Json): string | null {
  if (!isObject(pkg)) return null;
  // Each workspace has its own package.json, unchecked here; small static sites don't need them.
  if (pkg.workspaces !== undefined) return 'workspaces';
  for (const field of DEP_FIELDS) {
    const deps = pkg[field];
    if (deps === undefined) continue;
    if (!isObject(deps)) return field;
    for (const [name, spec] of Object.entries(deps)) if (!safeSpec(spec)) return `${name}@${String(spec)}`;
  }
  // npm `overrides` nest objects; every string value is a spec or a `$name` reference.
  const walk = (v: Json, path: string): string | null => {
    if (typeof v === 'string') return safeSpec(v) || OVERRIDE_REF.test(v) ? null : `${path}@${v}`;
    if (!isObject(v)) return path;
    for (const [k, inner] of Object.entries(v)) {
      const bad = walk(inner, k);
      if (bad) return bad;
    }
    return null;
  };
  return pkg.overrides === undefined ? null : walk(pkg.overrides, 'overrides');
}

/**
 * The first lockfile entry that would make npm fetch from outside the registry, or null.
 * Walks every `resolved` and `version` key, so lockfile v1, v2 and v3 are all covered.
 */
export function badResolved(lock: Json): string | null {
  const walk = (v: Json): string | null => {
    if (Array.isArray(v)) {
      for (const item of v) {
        const bad = walk(item);
        if (bad) return bad;
      }
      return null;
    }
    if (!isObject(v)) return null;
    for (const [k, inner] of Object.entries(v)) {
      if (k === 'resolved' && (typeof inner !== 'string' || !inner.startsWith(REGISTRY))) return String(inner);
      // v1 puts git and URL sources in `version`; registry versions never contain a colon.
      if (k === 'version' && typeof inner === 'string' && inner.includes(':') && !inner.startsWith('npm:')) return inner;
      const bad = walk(inner);
      if (bad) return bad;
    }
    return null;
  };
  return walk(lock);
}

const has = (pkg: Json, dep: string) =>
  isObject(pkg) && DEP_FIELDS.some((f) => isObject(pkg[f]) && Object.hasOwn(pkg[f] as object, dep));

/** Detection order (Q4): Next.js refused, Vite, CRA, plain static, otherwise refused. */
export async function detect(src: string, log: Log): Promise<Detected> {
  const pkgPath = join(src, 'package.json');
  const pkg = existsSync(pkgPath) ? await readJson(pkgPath, PACKAGE_JSON_MAX, 'package.json', log) : null;

  if (has(pkg, 'next')) throw new ApiError('UNSUPPORTED_NEXT');
  const framework: Framework | null = has(pkg, 'vite') ? 'vite' : has(pkg, 'react-scripts') ? 'cra' : null;
  if (!framework) {
    if (!existsSync(join(src, 'index.html'))) throw new ApiError('UNSUPPORTED');
    log('Plain static site: index.html at the root, nothing to build');
    return { framework: 'static', outDir: '' };
  }
  log(framework === 'vite' ? 'Vite project' : 'Create React App project');

  const spec = badSpec(pkg);
  if (spec) {
    log(spec === 'workspaces' ? 'package.json declares workspaces, which Ship does not install' : `package.json: ${spec} is not from the npm registry`);
    throw new ApiError('LOCKFILE_SOURCE');
  }
  // npm uses npm-shrinkwrap.json ahead of package-lock.json, so both are checked.
  const lockfiles = ['npm-shrinkwrap.json', 'package-lock.json'].filter((f) => existsSync(join(src, f)));
  for (const name of lockfiles) {
    const resolved = badResolved(await readJson(join(src, name), LOCKFILE_MAX, name, log));
    if (resolved) {
      log(`${name}: ${resolved} is not on ${REGISTRY}`);
      throw new ApiError('LOCKFILE_SOURCE');
    }
  }
  // Required: `npm install` would resolve, and fetch, URL dependencies before any check could run.
  if (!lockfiles.length) throw new ApiError('LOCKFILE_MISSING');
  if (existsSync(join(src, 'yarn.lock')) || existsSync(join(src, 'pnpm-lock.yaml')))
    log('Warning: Ship installs with npm; yarn.lock and pnpm-lock.yaml are ignored');
  return { framework, outDir: framework === 'vite' ? 'dist' : 'build' };
}
