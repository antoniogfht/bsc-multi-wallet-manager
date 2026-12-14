/** Called by STOP.bat: a clean shutdown, so the app stops at a safe point and removes private keys from memory. */

import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, isAlive, ownsProcess, readRuntime, sleep } from './common.mjs';

const exists = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const runtime = readRuntime();
if (!runtime) {
  console.log('The app is not running.');
  process.exit(0);
}

if (await isAlive(runtime)) {
  console.log('Stopping the app. A running batch, if any, is paused and can be resumed the next time you open the app.');
  await fetch(`${runtime.url}/api/shutdown`, { method: 'POST', headers: { 'x-bmw-shutdown': runtime.shutdownToken } }).catch(() => undefined);
  for (let i = 0; i < 80 && exists(runtime.pid); i++) await sleep(250);
}

if (exists(runtime.pid) && ownsProcess(runtime.pid)) {
  console.log('The app does not respond, forcing it to stop. Transactions were saved before they were sent, so nothing is lost.');
  spawnSync('taskkill.exe', ['/PID', String(runtime.pid), '/F'], { stdio: 'ignore', windowsHide: true });
}
rmSync(join(DATA_DIR, 'runtime.json'), { force: true });
console.log('Stopped. Private keys are no longer in memory.');
