/** Opens the SQLite database in the private file system of the browser (OPFS). */

import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { sleep } from '../server/core/sync.ts';
import { provideSqlite } from './shims/sqlite.ts';

export const DB_PATH = '/app.db';

export class NoStorageError extends Error {}

export async function openStorage(): Promise<void> {
  if (!(await navigator.storage?.getDirectory?.().catch(() => null))) {
    throw new NoStorageError('This browser does not offer private file storage');
  }
  // Only the storage layer used below. The others need special headers or keep data where it is easier to read.
  Object.assign(globalThis, { sqlite3ApiConfig: { disable: { vfs: { opfs: true, 'opfs-vfs': true, 'opfs-wl': true, kvvfs: true } } } });
  const sqlite3 = await sqlite3InitModule();
  for (let attempt = 1; ; attempt++) {
    try {
      const pool = await sqlite3.installOpfsSAHPoolVfs({
        name: 'bmw',
        directory: '/bsc-multi-wallet-manager',
        initialCapacity: 6,
        clearOnInit: false,
        // Without this, SQLite DELETES the stored database whenever it cannot be opened.
        preserveOnInitFailure: true,
        ...{ forceReinitIfPreviouslyFailed: true },
      });
      provideSqlite((path) => new pool.OpfsSAHPoolDb(path));
      return;
    } catch (err) {
      // Right after a reload, the previous worker may still hold the files for a moment.
      if (attempt >= 10) throw err;
      await sleep(200);
    }
  }
}
