import { describe, expect, it } from 'vitest';
import { BUILD_IMAGE, dockerRunArgs } from './sandbox.js';

const src = process.platform === 'win32' ? '\\\\wsl.localhost\\Ubuntu\\home\\u\\ship-builds\\abcd\\src' : '/srv/ship/builds/abcd/src';
const o = { src, uid: 10001, gid: 10001 };

const common = (network: string) => [
  'run', '--rm', '--name', 'ship-build-abcd', '--pull', 'never',
  '--network', network,
  '--memory', '512m', '--memory-swap', '1536m', '--cpus', '1', '--pids-limit', '256',
  '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--read-only', '--tmpfs', '/tmp:rw,size=64m',
  '--user', '10001:10001',
  '-e', 'HOME=/tmp', '-e', 'npm_config_cache=/work/.npm-cache', '-e', 'npm_config_update_notifier=false',
  '-e', 'npm_config_registry=https://registry.npmjs.org/',
  '--mount', `type=bind,source=${src},target=/work`, '-w', '/work',
  BUILD_IMAGE,
];

describe('dockerRunArgs', () => {
  it('install: network, always npm ci', () => {
    expect(dockerRunArgs('abcd', 'install', o)).toEqual([...common('bridge'), 'npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  });

  it('build, release and cleanup: no network', () => {
    expect(dockerRunArgs('abcd', 'build', o)).toEqual([...common('none'), 'npm', 'run', 'build']);
    expect(dockerRunArgs('abcd', 'release', { ...o, outDir: 'dist' })).toEqual([...common('none'), 'chmod', '-R', 'a+rX', '/work/dist']);
    expect(dockerRunArgs('abcd', 'cleanup', o)).toEqual([...common('none'), 'find', '/work', '-mindepth', '1', '-delete']);
  });

  it('pins the image by digest', () => {
    expect(BUILD_IMAGE).toMatch(/^node:24-bookworm-slim@sha256:[0-9a-f]{64}$/);
  });

  it.each(['ABCD', 'abc', 'abcde', 'ab;d', 'abc1', '../x', 'abcd --privileged'])('refuses the id %j', (id) => {
    expect(() => dockerRunArgs(id, 'build', o)).toThrow(/invalid deployment id/);
  });

  it('refuses a relative or comma-containing mount source, and a release without outDir', () => {
    expect(() => dockerRunArgs('abcd', 'build', { ...o, src: 'builds/abcd/src' })).toThrow(/mount source/);
    expect(() => dockerRunArgs('abcd', 'build', { ...o, src: `${src},readonly=false` })).toThrow(/mount source/);
    expect(() => dockerRunArgs('abcd', 'release', o)).toThrow(/outDir/);
    expect(() => dockerRunArgs('abcd', 'build', { ...o, uid: 0 })).toThrow(/above 0/);
    expect(() => dockerRunArgs('abcd', 'build', { ...o, gid: 0 })).toThrow(/above 0/);
  });
});
