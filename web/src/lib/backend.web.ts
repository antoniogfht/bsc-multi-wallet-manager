/**
 * How the interface reaches the core in the web version: messages to a worker in this browser.
 * No request goes to the server of this website.
 */

import type { WorkerMessage, WorkerRequest } from '../../../browser/protocol.ts';
import type { ApiErrorBody } from '../../../shared/types.ts';
import { ApiError } from './errors.ts';
import { tr } from './i18n.ts';
import { ownNetworksAllowed } from './ownNetworks.ts';

const worker = ownNetworksAllowed()
  ? new Worker(new URL('../../../browser/worker-open.ts', import.meta.url), { type: 'module' })
  : new Worker(new URL('../../../browser/worker.ts', import.meta.url), { type: 'module' });

let started!: () => void;
let refused!: (err: ApiError) => void;
const ready = new Promise<void>((resolve, reject) => {
  started = resolve;
  refused = reject;
});
// A failure is reported to every caller of send(). Without this line the browser would also log it as unhandled.
ready.catch(() => undefined);

const waiting = new Map<number, (r: Response) => void>();
let lastId = 0;

function reasonText(reason: 'other-tab' | 'no-storage' | 'error', detail: string): string {
  switch (reason) {
    case 'other-tab':
      return tr('Only one tab can use your wallets at a time, so two batches can never clash. Use the other tab, or close it and try again.');
    case 'no-storage':
      return tr('This browser does not allow the page to save data. Private windows often block it. Use a normal window in an up-to-date Chrome, Edge, Firefox or Safari.');
    case 'error':
      return tr('Your saved data could not be opened. Nothing was deleted. Details: {0}', detail);
  }
}

worker.addEventListener('message', (e: MessageEvent<WorkerMessage>) => {
  const m = e.data;
  if (m.type === 'ready') return started();
  if (m.type === 'failed') return refused(new ApiError(m.reason === 'other-tab' ? 'OTHER_TAB' : 'NOT_STARTED', reasonText(m.reason, m.message)));
  const answer = waiting.get(m.id);
  waiting.delete(m.id);
  answer?.(
    m.type === 'file'
      ? new Response(m.data, { headers: { 'content-type': m.contentType } })
      : new Response(m.json, { status: m.status, headers: { 'content-type': 'application/json' } }),
  );
});
worker.addEventListener('error', (e) => refused(new ApiError('NOT_STARTED', reasonText('error', e.message || 'worker'))));

export async function send(method: string, path: string, body: unknown): Promise<Response> {
  await ready;
  const id = ++lastId;
  const request: WorkerRequest = { id, method, path, body: body === undefined ? null : JSON.stringify(body) };
  const res = await new Promise<Response>((resolve) => {
    waiting.set(id, resolve);
    worker.postMessage(request);
  });
  if (!res.ok) {
    const { error } = (await res.json()) as ApiErrorBody;
    throw new ApiError(error.code, error.message);
  }
  // From now on the browser holds data worth keeping: ask it not to clear this data when the disk is almost full.
  if (path === '/api/vault/enable') void navigator.storage.persist().catch(() => false);
  return res;
}
