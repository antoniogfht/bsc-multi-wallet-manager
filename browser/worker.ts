/** Normal worker of the web version: its policy allows only the fixed list of servers in `networks.ts`. */

import { runBackend } from './run.ts';

runBackend(false);
