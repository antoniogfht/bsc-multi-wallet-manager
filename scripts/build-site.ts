/** Builds the website into dist/site: the pages in site/ and the web version of the app in app/. */

import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { allowedServers, ANY_SERVER, contentPolicy, WEB_CHAINS } from '../browser/networks.ts';
import { ROOT_DIR } from '../server/config.ts';

const out = join(ROOT_DIR, 'dist', 'site');
if (process.env['BMW_LOCAL_RPC'] || process.env['BMW_WEB_OUT']) throw new Error('BMW_LOCAL_RPC and BMW_WEB_OUT are for tests, unset them first');

rmSync(out, { recursive: true, force: true });
cpSync(join(ROOT_DIR, 'site'), out, { recursive: true });
const vite = join('node_modules', 'vite', 'bin', 'vite.js');
const { status } = spawnSync(process.execPath, [vite, 'build', '-c', 'vite.web.config.ts', '--logLevel', 'warn'], { cwd: ROOT_DIR, stdio: 'inherit' });
if (status !== 0) throw new Error('The web version could not be built');

/**
 * Read by Cloudflare Pages. A worker does not inherit the policy written in the HTML, it needs these headers.
 * `! Name` removes the header that the rule for the whole site has set, because two policies would both apply.
 */
const strict = `Content-Security-Policy: ${contentPolicy(allowedServers(WEB_CHAINS, null))}; frame-ancestors 'none'`;
const open = `Content-Security-Policy: ${contentPolicy(ANY_SERVER)}; frame-ancestors 'none'`;
appendFileSync(
  join(out, '_headers'),
  `
/app/*
  ! Content-Security-Policy
  ${strict}
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(self), clipboard-write=(self)
/app/assets/*
  Cache-Control: public, max-age=31536000, immutable
/app/assets/open/*
  ! Content-Security-Policy
  ${open}
`,
);
// Cloudflare ignores longer lines, and the worker would then run without any policy.
if (readFileSync(join(out, '_headers'), 'utf8').split('\n').some((line) => line.length > 1900)) throw new Error('A line in _headers is too long');

/**
 * The website was first published as bsc-wallet-manager.pages.dev. Its pages lead to the new address, but the app keeps
 * working there: browsers store wallets per address, so nobody could reach wallets saved at the old one otherwise.
 * Cloudflare sets this variable while it builds.
 */
if (/(^|\.)bsc-wallet-manager\.pages\.dev$/.test(new URL(process.env['CF_PAGES_URL'] ?? 'http://localhost').hostname)) {
  const to = 'https://evm-wallet-manager.pages.dev';
  writeFileSync(join(out, '_redirects'), ['/', '/index.html', '/vi', '/vi/'].map((path) => `${path} ${to}${path.startsWith('/vi') ? '/vi/' : '/'} 301\n`).join(''));
}

const js = (readdirSync(join(out, 'app', 'assets'), { recursive: true }) as string[]).filter((f) => f.endsWith('.js'));
if (js.filter((f) => /^open[\\/]worker-open-/.test(f)).length !== 1) throw new Error('The second worker is not in its own folder');
for (const f of js) {
  if (/https?:\/\/(127\.0\.0\.1|localhost):\d/.test(readFileSync(join(out, 'app', 'assets', f), 'utf8'))) throw new Error(`${f} contains the address of a test chain`);
}
console.log(`Website ready in ${out}`);
