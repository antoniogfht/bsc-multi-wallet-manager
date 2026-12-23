/**
 * How the interface reaches the core in the desktop app: over HTTP, on this computer only.
 * The build of the web version replaces this file with `backend.web.ts`.
 */

import type { ApiErrorBody } from '../../../shared/types.ts';
import { ApiError } from './errors.ts';
import { tr } from './i18n.ts';

/** The session token lives only in page memory, never in localStorage or a cookie. */
let token: string | null = null;

async function session(): Promise<string> {
  const res = await fetch('/api/session');
  if (!res.ok) throw new ApiError('OFFLINE', tr('Cannot reach the app'));
  token = ((await res.json()) as { csrfToken: string }).csrfToken;
  return token;
}

export async function send(method: string, path: string, body: unknown, retried = false): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        'x-bmw-token': token ?? (await session()),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('OFFLINE', tr('The app has stopped or lost its connection. Run START.bat again.'));
  }
  if (res.ok) return res;
  const error = ((await res.json().catch(() => null)) as ApiErrorBody | null)?.error;
  // The server just restarted: get a new token and retry exactly once.
  if (error?.code === 'BAD_TOKEN' && !retried) {
    await session();
    return send(method, path, body, true);
  }
  throw new ApiError(error?.code ?? 'HTTP', error?.message ?? tr('HTTP error {0}', res.status));
}
