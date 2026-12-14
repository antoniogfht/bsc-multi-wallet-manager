/** Called by START.bat: checks the environment, prepares the app, runs the server in the background and opens Chrome. */

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isAlive, ownsProcess, readRuntime, ROOT, sleep } from './common.mjs';

const MIN_NODE = 24;
const demo = process.argv.includes('--demo');

function fail(message) {
  console.error(`\n[ERROR] ${message}\n`);
  process.exit(1);
}

const run = (args) => spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' }).status === 0;

function installDependencies() {
  const stamp = join(ROOT, 'node_modules', '.bmw-lock');
  const hash = createHash('sha256').update(readFileSync(join(ROOT, 'package-lock.json'))).digest('hex');
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === hash) return;
  console.log('Installing libraries (first run or after an update only, needs the Internet)…');
  const npm = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (!existsSync(npm)) fail('npm, which comes with Node.js, was not found. Install the LTS version of Node.js again from https://nodejs.org');
  if (!run([npm, 'ci', '--no-audit', '--no-fund'])) {
    fail('Installing the libraries failed. Check your Internet connection, stop the running app with STOP.bat, then run START.bat again.');
  }
  writeFileSync(stamp, hash);
}

function newest(path) {
  if (!existsSync(path)) return 0;
  const s = statSync(path);
  if (!s.isDirectory()) return s.mtimeMs;
  return Math.max(0, ...readdirSync(path).map((f) => newest(join(path, f))));
}

function buildWeb() {
  const built = join(ROOT, 'dist', 'web', 'index.html');
  const source = Math.max(...['web', 'shared', 'vite.config.ts', 'package-lock.json'].map((p) => newest(join(ROOT, p))));
  if (existsSync(built) && statSync(built).mtimeMs >= source) return;
  console.log('Building the interface…');
  if (!run([join('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'warn'])) fail('Building the interface failed.');
}

/** Chrome registers itself in App Paths, whether it was installed for one user or for the whole computer. */
function findChrome() {
  for (const hive of ['HKCU', 'HKLM']) {
    const key = `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe`;
    const r = spawnSync('reg.exe', ['query', key, '/ve'], { encoding: 'utf8', windowsHide: true });
    const path = /REG_SZ\s+(.+?)\s*$/m.exec(r.stdout ?? '')?.[1]?.replace(/^"|"$/g, '');
    if (path && existsSync(path)) return path;
  }
  return [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map((d) => join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    .find((p) => existsSync(p));
}

function openBrowser(url) {
  if (process.env.NO_BROWSER === '1') return;
  const chrome = findChrome();
  const args = process.env.CHROME_INCOGNITO === '1' ? ['--incognito', url] : [url];
  if (!chrome) console.log('Google Chrome was not found, opening the default browser.');
  const child = chrome
    ? spawn(chrome, args, { detached: true, stdio: 'ignore' })
    : spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' });
  child.on('error', () => console.log(`Could not open a browser. Please open ${url} yourself`));
  child.unref();
}

async function startServer() {
  const logDir = join(ROOT, 'logs');
  mkdirSync(logDir, { recursive: true });
  const logFile = join(logDir, 'app.log');
  try {
    rmSync(join(logDir, 'app.previous.log'), { force: true });
    renameSync(logFile, join(logDir, 'app.previous.log'));
  } catch {
    // There is no old log yet, or another copy is writing to it: just append.
  }
  const out = openSync(logFile, 'a');
  // Absolute path, so STOP.bat recognises the process that belongs to this folder.
  const server = spawn(process.execPath, [join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out],
  });
  server.unref();
  for (let i = 0; i < 120; i++) {
    const runtime = readRuntime();
    if (await isAlive(runtime)) return runtime;
    // An early exit may mean START.bat was clicked twice: wait a little to notice the other copy.
    if (server.exitCode !== null && i > 40) break;
    await sleep(250);
  }
  const tail = readFileSync(logFile, 'utf8').trim().split('\n').slice(-12).join('\n');
  return fail(`The app could not start. End of the log:\n\n${tail}\n\nFull log: ${logFile}`);
}

async function startDemo() {
  const ready = join(ROOT, 'data-demo', 'ready');
  rmSync(ready, { force: true });
  const child = spawn(process.execPath, [join(ROOT, 'scripts', 'demo.ts')], { cwd: ROOT, stdio: 'inherit' });
  child.once('exit', (code) => process.exit(code ?? 0));
  // Ctrl+C reaches both processes: let the child clean up before exiting.
  process.on('SIGINT', () => undefined);
  while (!existsSync(ready)) await sleep(250);
  openBrowser(readRuntime(join(ROOT, 'data-demo')).url);
}

const major = Number(process.versions.node.split('.')[0]);
if (major < MIN_NODE) {
  fail(`Node.js ${MIN_NODE} or newer is required, this computer has ${process.versions.node}.\n        Update it at https://nodejs.org or run: winget upgrade OpenJS.NodeJS.LTS`);
}

console.log(demo ? 'BSC Multi-Wallet Manager, demo mode' : 'BSC Multi-Wallet Manager');
const current = demo ? null : readRuntime();
if (await isAlive(current)) {
  console.log(`The app is already running at ${current.url}`);
  openBrowser(current.url);
} else {
  if (current && ownsProcess(current.pid)) fail('The app is running but does not respond. Run STOP.bat, then START.bat again.');
  installDependencies();
  buildWeb();
  if (demo) await startDemo();
  else {
    const { url, port } = await startServer();
    const wanted = Number(process.env.PORT ?? 3000);
    if (port !== wanted) console.log(`Port ${wanted} is used by another program, switched to ${port}.`);
    console.log(`\nRunning at ${url}\nYou can close this window. To stop the app, run STOP.bat.`);
    openBrowser(url);
  }
}
