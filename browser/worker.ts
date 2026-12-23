/**
 * The web version's backend: the same core as the desktop app, running in a Web Worker instead of Node.js.
 *
 * There is no server. Private keys stay in the memory of this worker, which page scripts cannot read. The database is
 * in the browser, and requests go only to the blockchain and price servers listed in `networks.ts`.
 */

import './globals.ts';
import { errorMessage } from '../server/core/errors.ts';
import { log } from '../server/core/logger.ts';
import { registerRoutes } from '../server/routes.ts';
import { Services } from '../server/services.ts';
import type { ChainId } from '../shared/types.ts';
import { WEB_CHAINS } from './networks.ts';
import type { StartFailure, WorkerMessage, WorkerRequest } from './protocol.ts';
import { LocalRouter } from './router.ts';
import { DB_PATH, NoStorageError, openStorage } from './storage.ts';

/** Address of a simulated chain, set only in test builds. */
declare const __LOCAL_RPC_URL__: string | null;

const send = (message: WorkerMessage, transfer: Transferable[] = []): void => self.postMessage(message, { transfer });

/** Do not let the browser print the raw error: a library message may contain sensitive data. */
self.addEventListener('error', (e) => {
  e.preventDefault();
  log.error(`Unexpected error: ${errorMessage(e.error)}`);
});
self.addEventListener('unhandledrejection', (e) => {
  e.preventDefault();
  log.error(`Unhandled promise rejection: ${errorMessage(e.reason)}`);
});

async function start(): Promise<void> {
  await openStorage();
  const chains: ChainId[] = __LOCAL_RPC_URL__ ? [31337, ...WEB_CHAINS] : [...WEB_CHAINS];
  const services = new Services(
    {
      port: 0,
      dataDir: '',
      webDir: '',
      localRpcUrl: __LOCAL_RPC_URL__,
      envRpcUrls: { 56: [], 97: [] },
      envApiKeys: { moralis: null, ankr: null, nodereal: null, binplorer: null },
    },
    // A browser's fetch refuses to run as a method of another object, so it is wrapped.
    { dbPath: DB_PATH, chains, askBinance: false, fetchFn: (url, init) => fetch(url, init) },
  );
  const router = new LocalRouter();
  registerRoutes(router, services);
  services.startBackground();

  self.addEventListener('message', (e: MessageEvent<WorkerRequest>) => {
    const { id, method, path, body } = e.data;
    void router.handle(method, path, body).then((r) => {
      if ('json' in r) send({ type: 'reply', id, status: r.status, json: r.json });
      else send({ type: 'file', id, contentType: r.contentType, data: r.data }, [r.data.buffer]);
    });
  });
  send({ type: 'ready' });
}

const failed = (reason: StartFailure, err: unknown): void => {
  log.error(`Could not start: ${errorMessage(err)}`);
  send({ type: 'failed', reason, message: errorMessage(err).slice(0, 300) });
};

/**
 * One tab at a time: two copies on one database could hand out the same nonce. The lock is held until the tab closes.
 * Holding it also tells the browser not to freeze this tab in the background while a batch is running.
 */
navigator.locks
  .request('bsc-multi-wallet-manager', { signal: AbortSignal.timeout(3000) }, async () => {
    try {
      await start();
    } catch (err) {
      failed(err instanceof NoStorageError ? 'no-storage' : 'error', err);
      return;
    }
    await new Promise(() => undefined);
  })
  .catch((err: unknown) => failed('other-tab', err));
