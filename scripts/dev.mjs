// Dev runner (design doc section 14). Windows can't spawn the npm/tsc .cmd shims
// without a shell, so every tool runs as `node <entry point>`.
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const tsc = join(root, 'node_modules/typescript/bin/tsc');
const vite = join(root, 'node_modules/vite/bin/vite.js');
const node = process.execPath;

// Build once so apps/api/dist exists before the API starts.
const first = spawnSync(node, [tsc, '-b'], { cwd: root, stdio: 'inherit' });
if (first.status !== 0) process.exit(first.status ?? 1);

const children = [
  spawn(node, [tsc, '-b', '--watch', '--preserveWatchOutput'], {
    cwd: root,
    stdio: 'inherit',
  }),
  spawn(
    node,
    ['--watch', '--env-file-if-exists=.env', 'apps/api/dist/server.js'],
    {
      cwd: root,
      stdio: 'inherit',
    },
  ),
  spawn(node, [vite], { cwd: join(root, 'apps/web'), stdio: 'inherit' }),
];

function stopAll(code) {
  for (const child of children) child.kill();
  process.exit(code);
}

for (const child of children) child.on('exit', (code) => stopAll(code ?? 1));
process.on('SIGINT', () => stopAll(0));
