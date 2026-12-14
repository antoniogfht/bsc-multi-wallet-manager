/** Shared by start.mjs and stop.mjs. Plain JavaScript, does not depend on node_modules. */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const APP_ID = 'bsc-multi-wallet-manager';

const envFile = join(ROOT, '.env');
if (existsSync(envFile) && process.loadEnvFile) process.loadEnvFile(envFile);

export const DATA_DIR = resolve(ROOT, process.env.DATA_DIR ?? 'data');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function readRuntime(dataDir = DATA_DIR) {
  try {
    return JSON.parse(readFileSync(join(dataDir, 'runtime.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** True only when the process that wrote runtime.json is the one answering, not another app on the same port. */
export async function isAlive(runtime) {
  if (!runtime) return false;
  try {
    const res = await fetch(`${runtime.url}/api/health`, { signal: AbortSignal.timeout(2000) });
    const body = await res.json();
    return body.app === APP_ID && body.instance === runtime.instance;
  } catch {
    return false;
  }
}

/** Checks that a PID really is the server of this folder, so a reused PID never gets another process stopped. */
export function ownsProcess(pid) {
  if (!Number.isInteger(pid)) return false;
  const query = `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', windowsHide: true });
  return (r.stdout ?? '').includes(join(ROOT, 'server', 'index.ts'));
}
