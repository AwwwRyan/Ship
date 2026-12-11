// Preloaded into every node process `npm run dev` starts (NODE_OPTIONS --import), including
// `node --watch`'s inner API process: exits once dev.mjs is gone. dev.mjs stops its children
// when it can, but a force-killed process runs no handlers, and on Windows killing a child
// leaves its own children running, holding ports 3001 and 5173.
import { isMainThread } from 'node:worker_threads';

const parent = Number(process.env.SHIP_DEV_PID);
if (isMainThread && parent) {
  setInterval(() => {
    try {
      process.kill(parent, 0); // signal 0: only checks the process exists
    } catch (err) {
      if (err.code === 'ESRCH') process.exit(0);
    }
  }, 1000).unref();
}
