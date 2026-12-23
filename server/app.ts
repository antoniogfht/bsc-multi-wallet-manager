import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { APP_ID, APP_VERSION } from '../shared/constants.ts';
import type { ApiErrorBody } from '../shared/types.ts';
import { AppError } from './core/errors.ts';
import { registerRoutes, toApiError } from './routes.ts';
import type { Services } from './services.ts';

function sameToken(a: unknown, b: string): boolean {
  if (typeof a !== 'string') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface AppOptions {
  webDir: string | null;
  /** Token known only to the STOP.bat script, used to shut the app down cleanly. */
  shutdownToken?: string;
  onShutdown?: () => void;
}

export function buildApp(services: Services, options: AppOptions): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024, trustProxy: false });

  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=(self), clipboard-write=(self)',
    });
    guard(req, services.csrfToken);
    if (routeOf(req).startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  app.setErrorHandler((err: unknown, _req, reply) => {
    const { status, body } = toApiError(err);
    void reply.status(status).send(body);
  });

  // ---------- System ----------
  app.get('/api/health', async () => ({ app: APP_ID, version: APP_VERSION, instance: services.instanceId }));
  app.get('/api/session', async () => ({ csrfToken: services.csrfToken }));
  app.post('/api/shutdown', async (req) => {
    if (!options.shutdownToken || !sameToken(req.headers['x-bmw-shutdown'], options.shutdownToken)) {
      throw new AppError('FORBIDDEN', 'Not allowed', 403);
    }
    setTimeout(() => options.onShutdown?.(), 50);
    return { ok: true };
  });

  registerRoutes(app, services);

  if (options.webDir && existsSync(options.webDir)) {
    void app.register(fastifyStatic, { root: options.webDir, index: 'index.html', cacheControl: false });
  }
  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } } satisfies ApiErrorBody),
  );
  return app;
}

/**
 * Path of the matched route, not the raw URL string: "/%61pi/state" also leads to the route
 * "/api/state" and must go through the same checks.
 */
const routeOf = (req: FastifyRequest): string => req.routeOptions.url ?? '';

/**
 * Three layers that block access from other websites:
 *  - Host must be localhost: defeats DNS rebinding.
 *  - Origin / Sec-Fetch-Site must be same-origin: blocks CSRF and cross-site reads.
 *  - Every API (except health/session) needs a random token that another origin cannot read.
 */
function guard(req: FastifyRequest, csrfToken: string): void {
  const forbidden = (m: string): AppError => new AppError('FORBIDDEN', m, 403);
  const host = req.headers.host ?? '';
  if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(host)) throw forbidden('Host not allowed');

  const { origin } = req.headers;
  if (origin !== undefined && origin !== `http://${host}`) throw forbidden('Origin not allowed');

  const route = routeOf(req);
  if (!route.startsWith('/api/')) return;
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') throw forbidden('Blocked a request from another website');

  if (route === '/api/health' || route === '/api/session' || route === '/api/shutdown') return;
  if (!sameToken(req.headers['x-bmw-token'], csrfToken)) {
    throw new AppError('BAD_TOKEN', 'Your session has expired. Reload the page.', 403);
  }
}
