/** Runs the shared API routes without an HTTP server. */

import { AppError } from '../server/core/errors.ts';
import { toApiError } from '../server/routes.ts';
import type { ApiHandler, ApiReply, ApiRouter } from '../server/routes.ts';

interface Route {
  method: string;
  parts: string[];
  handler: ApiHandler;
}

export type LocalResponse =
  | { status: number; json: string }
  | { status: 200; contentType: string; data: Uint8Array<ArrayBuffer> };

export class LocalRouter implements ApiRouter {
  readonly #routes: Route[] = [];

  get(path: string, handler: ApiHandler): void {
    this.#add('GET', path, handler);
  }

  post(path: string, handler: ApiHandler): void {
    this.#add('POST', path, handler);
  }

  put(path: string, handler: ApiHandler): void {
    this.#add('PUT', path, handler);
  }

  #add(method: string, path: string, handler: ApiHandler): void {
    this.#routes.push({ method, parts: path.split('/'), handler });
  }

  async handle(method: string, url: string, body: string | null): Promise<LocalResponse> {
    try {
      const [path = '', query = ''] = url.split('?', 2);
      const found = this.#match(method, path);
      if (!found) throw new AppError('NOT_FOUND', 'Not found', 404);
      let file: { contentType: string; data: Uint8Array<ArrayBuffer> } | null = null;
      let contentType = 'application/octet-stream';
      const reply: ApiReply = {
        header(name, value) {
          if (name.toLowerCase() === 'content-type') contentType = value;
          return reply;
        },
        send(data) {
          // A copy with a buffer of its own, so it can be handed over to the page.
          file = { contentType, data: new Uint8Array(data) };
        },
      };
      const result = await found.handler(
        {
          body: body === null ? undefined : (JSON.parse(body) as unknown),
          params: found.params,
          query: Object.fromEntries(new URLSearchParams(query)),
        },
        reply,
      );
      if (file) return { status: 200, ...(file as { contentType: string; data: Uint8Array<ArrayBuffer> }) };
      return { status: 200, json: JSON.stringify(result) };
    } catch (err) {
      const { status, body: error } = toApiError(err);
      return { status, json: JSON.stringify(error) };
    }
  }

  #match(method: string, path: string): { handler: ApiHandler; params: Record<string, string> } | null {
    const parts = path.split('/');
    for (const r of this.#routes) {
      if (r.method !== method || r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      const same = r.parts.every((want, i) => {
        const part = parts[i] as string;
        if (!want.startsWith(':')) return want === part;
        params[want.slice(1)] = decodeURIComponent(part);
        return true;
      });
      if (same) return { handler: r.handler, params };
    }
    return null;
  }
}
