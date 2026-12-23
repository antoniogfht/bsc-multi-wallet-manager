/**
 * Builds the web version: the same interface, with the core running in a worker inside the browser.
 * `npm run build:site` puts it together with the website.
 */

import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { contentPolicy } from './browser/networks.ts';

const ROOT = import.meta.dirname;
/** A simulated chain on this computer, for tests only. `build:site` refuses to publish a build that has it. */
const localRpcUrl = process.env['BMW_LOCAL_RPC'] ?? null;

/** `backend.ts` and `version.ts` have a second copy for the web version. */
const webFiles = (): Plugin => ({
  name: 'web-version-files',
  enforce: 'pre',
  resolveId(id) {
    const name = /^\.{1,2}\/(?:.*\/)?(backend|version)\.ts$/.exec(id)?.[1];
    return name ? resolve(ROOT, `web/src/lib/${name}.web.ts`) : null;
  },
});

const policy = (): Plugin => ({
  name: 'web-version-policy',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: contentPolicy([]) }, injectTo: 'head-prepend' },
  ],
});

/** Every `node:` module the core uses has a small replacement. An unknown one stops the build. */
const alias = [{ find: /^node:(.+)$/, replacement: resolve(ROOT, 'browser/shims/$1.ts') }];

export default defineConfig({
  root: 'web',
  base: './',
  define: { __LOCAL_RPC_URL__: JSON.stringify(localRpcUrl) },
  resolve: { alias },
  plugins: [webFiles(), react(), tailwindcss(), policy()],
  worker: {
    format: 'es',
    plugins: () => [webFiles()],
    // Each worker gets its own policy from the server, so the two are in different folders.
    rolldownOptions: { output: { entryFileNames: ({ name }) => `assets/${name === 'worker-open' ? 'open/' : ''}[name]-[hash].js` } },
  },
  build: {
    outDir: process.env['BMW_WEB_OUT'] ?? '../dist/site/app',
    emptyOutDir: true,
    target: 'es2023',
    sourcemap: false,
    modulePreload: { polyfill: false },
  },
});
