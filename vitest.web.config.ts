/**
 * Runs the tests of the core again with the replacements the web version uses for `node:sqlite`, `node:crypto`,
 * `node:zlib` and `node:timers`. Only the code in `server/` gets them, the tests themselves keep Node.js.
 */

import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const SHIMS = resolve(import.meta.dirname, 'browser/shims').replaceAll('\\', '/');

export default defineConfig({
  plugins: [
    {
      name: 'web-version-replacements',
      enforce: 'pre',
      // Vitest never asks plugins where a `node:` module is, so the import line itself is rewritten.
      transform(code, id) {
        if (!/\/server\/(core\/|services|routes)/.test(id.replaceAll('\\', '/'))) return null;
        return code.replace(/from 'node:(crypto|sqlite|zlib|timers\/promises)'/g, (_, name: string) => `from '${SHIMS}/${name}.ts'`);
      },
    },
  ],
  test: {
    include: ['test/web/*.test.ts', 'test/integration/{api,background,batch,hardening,native,networks,portfolio,resilience}.test.ts', 'test/unit/{hardening,math,security}.test.ts'],
    environment: 'node',
    setupFiles: ['test/helpers/webCore.ts'],
    env: { LOG_LEVEL: 'error' },
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
