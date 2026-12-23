/**
 * Used instead of `worker.ts` after the user allowed networks and RPCs of their own. Its policy allows every https
 * address, so it is a separate file: the browser reads the policy of a worker from the reply that carries its file.
 */

import { runBackend } from './run.ts';

runBackend(true);
