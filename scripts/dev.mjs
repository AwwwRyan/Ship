// Dev runner (design doc section 14). Windows can't spawn the npm/tsc .cmd shims
// without a shell, so every tool runs as `node <entry point>`.
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = join(import.meta.dirname, '..');
const tsc = join(root, 'node_modules/typescript/bin/tsc');
const vite = join(root, 'node_modules/vite/bin/vite.js');
const node = process.execPath;

// Build once so apps/api/dist exists before the API starts.
const first = spawnSync(node, [tsc, '-b'], { cwd: root, stdio: 'inherit' });
if (first.status !== 0) process.exit(first.status ?? 1);

// Every node process below (and their node children) exits once this one is gone, however it ended.
const watchdog = pathToFileURL(join(import.meta.dirname, 'dev-watchdog.mjs')).href;
const env = {
  ...process.env,
  SHIP_DEV_PID: String(process.pid),
  NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${watchdog}`.trim(),
};

const children = [
  spawn(node, [tsc, '-b', '--watch', '--preserveWatchOutput'], { cwd: root, stdio: 'inherit', env }),
  spawn(node, ['--watch', '--env-file-if-exists=.env', 'apps/api/dist/server.js'], { cwd: root, stdio: 'inherit', env }),
  spawn(node, [vite], { cwd: join(root, 'apps/web'), stdio: 'inherit', env }),
];

let stopping = false;
function stopAll(code) {
  if (!stopping) {
    stopping = true;
    for (const child of children) if (child.exitCode === null) child.kill();
  }
  process.exit(code);
}

// One child ending (a crash, a port already taken) ends the whole stack.
for (const child of children) child.on('exit', (code) => stopAll(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(signal, () => stopAll(0));
process.on('uncaughtException', (err) => {
  console.error(err);
  stopAll(1);
});
// Whatever started this (npm, a terminal) can die without a signal reaching here, as when a tool
// stops `npm run dev` by killing npm: go with it, as the children go with this one.
const parent = process.ppid;
setInterval(() => {
  try {
    process.kill(parent, 0);
  } catch (err) {
    if (err.code === 'ESRCH') stopAll(0);
  }
}, 1000).unref();
// Any other way out (process.exit from anywhere): still take the children down.
process.on('exit', () => {
  if (!stopping) for (const child of children) child.kill();
});
