/** Builds the website into dist/site: the pages in site/ and the web version of the app in app/. */

import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { allowedServers, contentPolicy, WEB_CHAINS } from '../browser/networks.ts';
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
appendFileSync(
  join(out, '_headers'),
  `
/app/*
  ! Content-Security-Policy
  Content-Security-Policy: ${contentPolicy(allowedServers(WEB_CHAINS, null))}; frame-ancestors 'none'
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(self), clipboard-write=(self)
/app/assets/*
  Cache-Control: public, max-age=31536000, immutable
`,
);

const js = readdirSync(join(out, 'app', 'assets')).filter((f) => f.endsWith('.js'));
for (const f of js) {
  if (/https?:\/\/(127\.0\.0\.1|localhost):\d/.test(readFileSync(join(out, 'app', 'assets', f), 'utf8'))) throw new Error(`${f} contains the address of a test chain`);
}
console.log(`Website ready in ${out}`);
