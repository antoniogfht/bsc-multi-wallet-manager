/** Shared by start.mjs and stop.mjs. Plain JavaScript, does not depend on node_modules. */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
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

const builtPage = (root) => join(root, 'dist', 'web', 'index.html');
const buildRecord = (root) => join(root, 'dist', 'web', '.source-sha256');

/**
 * Fingerprint of everything the interface is built from. File dates cannot be used: files from a ZIP
 * or a copy keep their old dates, so an update would look older than the last build.
 */
function interfaceFingerprint(root) {
  const files = ['vite.config.ts', 'package-lock.json'];
  for (const dir of ['web', 'shared']) {
    for (const f of readdirSync(join(root, dir), { recursive: true, withFileTypes: true })) {
      if (f.isFile()) files.push(relative(root, join(f.parentPath, f.name)));
    }
  }
  const hash = createHash('sha256');
  for (const file of files.sort()) {
    const content = readFileSync(join(root, file));
    hash.update(`${file}\0${content.length}\0`).update(content);
  }
  return hash.digest('hex');
}

/** True when the built interface matches the source code in this folder. */
export function interfaceIsCurrent(root = ROOT) {
  try {
    return existsSync(builtPage(root)) && readFileSync(buildRecord(root), 'utf8') === interfaceFingerprint(root);
  } catch {
    return false;
  }
}

/** Call after a successful build. Vite empties the folder before every build, which also removes an old record. */
export function recordInterfaceBuild(root = ROOT) {
  writeFileSync(buildRecord(root), interfaceFingerprint(root));
}
