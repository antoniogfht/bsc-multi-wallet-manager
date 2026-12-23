/** Messages between the page and the worker that runs the core. */

/** Why the worker could not start. */
export type StartFailure = 'other-tab' | 'no-storage' | 'error';

/** Bodies are JSON text, so both sides see exactly what an HTTP client and server would see. */
export interface WorkerRequest {
  id: number;
  method: string;
  path: string;
  body: string | null;
}

export type WorkerMessage =
  | { type: 'ready' }
  | { type: 'failed'; reason: StartFailure; message: string }
  | { type: 'reply'; id: number; status: number; json: string }
  | { type: 'file'; id: number; contentType: string; data: Uint8Array<ArrayBuffer> };
