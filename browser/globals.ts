/** Node.js globals the core expects. Must be the first import of the worker. */

import { Buffer } from 'buffer';

/** The console is the only log of the web version. `logger.ts` has already removed keys, hashes and URLs. */
// eslint-disable-next-line no-console
const print = { write: (line: string): void => console.info(line.trimEnd()) };

Object.assign(globalThis, { Buffer, process: { env: {}, stdout: print, stderr: print } });
