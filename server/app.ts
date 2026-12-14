import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { getAddress, isAddress } from 'viem';
import { z } from 'zod';
import { vietnameseOf } from '../shared/i18n.ts';
import { EXPORT_VI } from '../shared/messages.vi.ts';
import type { Address, ApiErrorBody } from '../shared/types.ts';
import { APP_ID, APP_VERSION } from './config.ts';
import { AppError, errorMessage } from './core/errors.ts';
import { toCsv, toXlsx } from './core/exporter.ts';
import type { Table } from './core/exporter.ts';
import { looksLikeSecret } from './core/keyImport.ts';
import { log, redact } from './core/logger.ts';
import { formatBnb, formatUnits, parseUnits } from './core/units.ts';
import type { Services } from './services.ts';

const address = z.string().refine((s) => isAddress(s, { strict: false }), 'Invalid address').transform((s) => getAddress(s));
const addresses = z.array(address).min(1).max(5000);
const amount = z.string().trim().max(100);
const password = z.string().max(1024);

const schemas = {
  import: z.object({ text: z.string().max(1_500_000), dryRun: z.boolean() }),
  addresses: z.object({ addresses }),
  label: z.object({ address, label: z.string().trim().max(60) }),
  password: z.object({ password }),
  changePassword: z.object({ current: password, next: password }),
  destroy: z.object({ confirm: z.literal('DELETE VAULT') }),
  lock: z.object({ force: z.boolean() }),
  token: z.object({ address: z.string().trim().max(100) }),
  hideToken: z.object({ address, hidden: z.boolean() }),
  scan: z.object({ discover: z.boolean(), wallets: addresses.optional() }),
  master: z.union([
    z.object({ privateKey: z.string().min(1).max(200) }).strict(),
    z.object({ address }).strict(),
  ]),
  transfer: z.object({
    /** 'native' = transfer BNB. */
    token: z.union([z.literal('native'), address]),
    sources: addresses,
    destination: z.string().max(100),
    mode: z.enum(['max', 'fixed', 'threshold']),
    fixedAmount: amount.nullable(),
    minBalance: amount.nullable(),
    autoFund: z.boolean(),
    autoSweep: z.boolean(),
    concurrency: z.number().int().min(1).max(20),
  }),
  sweep: z.object({ sources: addresses }),
  execute: z.object({ confirmDestination: z.string().max(60) }),
  retry: z.object({
    itemIds: z.array(z.number().int().positive()).max(5000).nullable(),
    acknowledgeReview: z.boolean(),
  }),
  rpcs: z.object({ urls: z.array(z.string().max(500)).max(10) }),
  apiKey: z.object({ name: z.enum(['moralis', 'ankr', 'nodereal', 'binplorer']), value: z.string().trim().max(2000).nullable() }),
  txQuery: z.object({
    purpose: z.enum(['fund', 'transfer', 'sweep']).optional(),
    status: z.enum(['signed', 'pending', 'success', 'reverted', 'rejected', 'dropped']).optional(),
    search: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }),
};

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  // Name the field only. Never repeat the value, it could be a private key or a password.
  const issue = r.error.issues[0];
  throw new AppError('BAD_REQUEST', `Invalid request data (${issue?.path.join('.') || 'body'})`);
}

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
    let status = 500;
    let body: ApiErrorBody = { error: { code: 'INTERNAL', message: 'Internal application error' } };
    if (err instanceof AppError) {
      status = err.status;
      body = { error: { code: err.code, message: redact(err.message) } };
    } else {
      const statusCode = (err as { statusCode?: number }).statusCode;
      if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
        status = statusCode;
        body = { error: { code: 'BAD_REQUEST', message: 'Invalid request' } };
      } else {
        log.error(`Unexpected error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
        body.error.message = `Error: ${redact(errorMessage(err)).slice(0, 300)}`;
      }
    }
    void reply.status(status).send(body);
  });

  const { portfolio, vault, settings, engine, store, planner } = services;

  // ---------- System ----------
  app.get('/api/health', async () => ({ app: APP_ID, version: APP_VERSION, instance: services.instanceId }));
  app.get('/api/session', async () => ({ csrfToken: services.csrfToken }));
  app.get('/api/state', async () => services.state());
  app.post('/api/activity', async () => {
    services.touch();
    return { ok: true };
  });
  app.post('/api/shutdown', async (req) => {
    if (!options.shutdownToken || !sameToken(req.headers['x-bmw-shutdown'], options.shutdownToken)) {
      throw new AppError('FORBIDDEN', 'Not allowed', 403);
    }
    setTimeout(() => options.onShutdown?.(), 50);
    return { ok: true };
  });

  // ---------- Vault ----------
  app.post('/api/vault/unlock', async (req) => ({
    keys: await services.unlock(parse(schemas.password, req.body).password),
  }));
  app.post('/api/vault/lock', async (req) => {
    await services.lock(parse(schemas.lock, req.body).force);
    return { ok: true };
  });
  app.post('/api/vault/enable', async (req) => {
    await vault.enableEncryption(parse(schemas.password, req.body).password);
    return { ok: true };
  });
  app.post('/api/vault/change-password', async (req) => {
    const b = parse(schemas.changePassword, req.body);
    await vault.changePassword(b.current, b.next);
    return { ok: true };
  });
  app.post('/api/vault/disable', async (req) => {
    await vault.disableEncryption(parse(schemas.password, req.body).password);
    return { ok: true };
  });
  app.post('/api/vault/destroy', async (req) => {
    parse(schemas.destroy, req.body);
    if (engine.activeJobId) throw new AppError('JOB_RUNNING', 'A batch is running', 409);
    vault.destroyStorage();
    return { ok: true };
  });

  // ---------- Wallets ----------
  app.get('/api/wallets', async () => portfolio.listWallets(services.chainId));
  app.post('/api/wallets/import', async (req) => {
    const b = parse(schemas.import, req.body);
    const result = services.importWallets(b.text, b.dryRun);
    const changed = [...result.added, ...result.reattached];
    if (!b.dryRun && changed.length > 0) portfolio.scanNewWallets(services.chainId, changed);
    return result;
  });
  app.post('/api/wallets/delete', async (req) => {
    services.removeWallets(parse(schemas.addresses, req.body).addresses);
    return { ok: true };
  });
  app.post('/api/wallets/label', async (req) => {
    const b = parse(schemas.label, req.body);
    if (b.label && looksLikeSecret(b.label)) {
      throw new AppError('BAD_LABEL', 'This label looks like a seed phrase or a secret key. Labels are stored unencrypted, so they must not contain one');
    }
    portfolio.setLabel(b.address, b.label);
    return { ok: true };
  });

  // ---------- Tokens and balances ----------
  app.get('/api/portfolio', async () => portfolio.portfolio(services.chainId));
  app.post('/api/tokens', async (req) => {
    const chainId = services.chainId;
    const token = await portfolio.addCustomToken(chainId, parse(schemas.token, req.body).address);
    const wallets = portfolio.walletAddresses();
    if (wallets.length > 0) await portfolio.refreshBalances(chainId, wallets);
    return token;
  });
  app.post('/api/tokens/hide', async (req) => {
    const b = parse(schemas.hideToken, req.body);
    portfolio.setHidden(services.chainId, b.address, b.hidden);
    return { ok: true };
  });
  app.post('/api/tokens/delete', async (req) => {
    for (const a of parse(schemas.addresses, req.body).addresses) portfolio.removeToken(services.chainId, a);
    return { ok: true };
  });
  app.post('/api/scan', async (req) => {
    const b = parse(schemas.scan, req.body);
    portfolio.startScan(services.chainId, {
      discover: b.discover,
      ...(b.wallets ? { wallets: b.wallets } : {}),
    });
    return { ok: true };
  });

  // ---------- Master Gas Wallet ----------
  app.post('/api/master', async (req) => {
    const b = parse(schemas.master, req.body);
    const master = services.setMaster(b);
    await portfolio.refreshPair(services.chainId, master, null).catch(() => undefined);
    return { address: master };
  });
  app.post('/api/master/clear', async () => {
    services.clearMaster();
    return { ok: true };
  });

  // ---------- Transaction batches ----------
  const jobView = (id: string): unknown => {
    const job = store.fullJob(id, portfolio.labels());
    if (!job) throw new AppError('NOT_FOUND', 'Batch not found', 404);
    return job;
  };
  const jobId = (req: FastifyRequest): string => parse(z.object({ id: z.uuid() }), req.params).id;

  app.get('/api/jobs', async () => store.listJobs(services.chainId, 100));
  app.get('/api/jobs/:id', async (req) => jobView(jobId(req)));
  app.post('/api/jobs/transfer', async (req) => {
    const b = parse(schemas.transfer, req.body);
    const chainId = services.chainId;
    const toUnits = (v: string | null, decimals: number): bigint | null =>
      v === null || v === '' ? null : parseUnits(v, decimals);
    if (b.token === 'native') {
      const { sources, destination, mode, concurrency } = b;
      const amounts = { fixedAmount: toUnits(b.fixedAmount, 18), minBalance: toUnits(b.minBalance, 18) };
      return jobView(await planner.planNativeTransfer(chainId, { sources, destination, mode, concurrency, ...amounts }));
    }
    const token = portfolio.getToken(chainId, b.token) ?? (await portfolio.addCustomToken(chainId, b.token));
    const id = await planner.planTransfer(chainId, {
      ...b,
      token: b.token,
      fixedAmount: toUnits(b.fixedAmount, token.decimals),
      minBalance: toUnits(b.minBalance, token.decimals),
    });
    return jobView(id);
  });
  app.post('/api/jobs/sweep', async (req) => {
    const b = parse(schemas.sweep, req.body);
    return jobView(await planner.planSweep(services.chainId, b.sources, settings.get().batch.concurrency));
  });
  app.post('/api/jobs/:id/execute', async (req) => {
    const id = jobId(req);
    const job = store.job(id);
    if (!job) throw new AppError('NOT_FOUND', 'Batch not found', 404);
    // The confirmation is checked on the server, so a broken interface cannot skip this step.
    const typed = parse(schemas.execute, req.body).confirmDestination.trim().toLowerCase();
    if (typed !== job.destination.slice(-6).toLowerCase()) {
      throw new AppError('CONFIRM_MISMATCH', 'The last 6 characters of the destination do not match');
    }
    if (job.chainId !== services.chainId) {
      throw new AppError('WRONG_NETWORK', 'This batch was created for a different network than the one selected', 409);
    }
    engine.start(id);
    return jobView(id);
  });
  app.post('/api/jobs/:id/cancel', async (req) => {
    await engine.cancel(jobId(req));
    return { ok: true };
  });
  app.post('/api/jobs/:id/resume', async (req) => {
    engine.resume(jobId(req));
    return { ok: true };
  });
  app.post('/api/jobs/:id/retry', async (req) => {
    const b = parse(schemas.retry, req.body);
    engine.retry(jobId(req), b.itemIds, b.acknowledgeReview);
    return { ok: true };
  });

  app.get('/api/txs', async (req) => {
    const q = parse(schemas.txQuery, req.query);
    return store.listTxs({ ...q, chainId: services.chainId });
  });

  // ---------- Settings ----------
  app.put('/api/settings', async (req) => services.updateSettings(req.body));
  app.put('/api/settings/rpcs', async (req) => {
    services.setCustomRpcs(services.chainId, parse(schemas.rpcs, req.body).urls);
    return { ok: true };
  });
  app.put('/api/settings/api-key', async (req) => {
    const b = parse(schemas.apiKey, req.body);
    services.setApiKey(b.name, b.value);
    return { ok: true };
  });
  app.post('/api/network/probe', async () => {
    await services.probeNetwork();
    return services.state().networkStatus;
  });

  // ---------- File export ----------
  app.get('/api/export/:kind', async (req, reply) => {
    const { kind } = parse(
      z.object({ kind: z.enum(['wallets.csv', 'portfolio.csv', 'portfolio.xlsx', 'transactions.csv']) }),
      req.params,
    );
    const vietnamese = parse(z.object({ lang: z.enum(['en', 'vi']).default('en') }), req.query).lang === 'vi';
    const source =
      kind === 'wallets.csv' ? walletTable(services) : kind === 'transactions.csv' ? txTable(services) : holdingTable(services);
    const table = vietnamese ? vietnameseTable(source, kind === 'transactions.csv') : source;
    const xlsx = kind.endsWith('.xlsx');
    const sheet = 'Token balances';
    const body = xlsx ? toXlsx(vietnamese ? (EXPORT_VI[sheet] ?? sheet) : sheet, table) : toCsv(table);
    return reply
      .header('Content-Type', xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${kind}"`)
      .send(body);
  });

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

// ---------- Export tables ----------

/** Translates column titles, transaction types and error sentences. Labels, token names and numbers stay as they are. */
function vietnameseTable([header = [], ...rows]: Table, isTxs: boolean): Table {
  const word = (s: string): string => EXPORT_VI[s] ?? s;
  return [
    header.map(word),
    ...(isTxs ? rows.map((r) => r.map((cell, i) => (i === 1 ? word(cell) : i === 9 ? vietnameseOf(cell) : cell))) : rows),
  ];
}

const time = (ms: number): string => new Date(ms).toLocaleString('sv-SE');
const usd = (micros: string | null): string => (micros === null ? '' : formatUnits(BigInt(micros), 6));

function walletTable(s: Services): Table {
  return [
    ['No.', 'Label', 'Wallet address', 'BNB', 'Total USD', 'Token types', 'Updated at'],
    ...s.portfolio.listWallets(s.chainId).map((w) => [
      String(w.index),
      w.label,
      w.address,
      w.bnb === null ? '' : formatBnb(BigInt(w.bnb)),
      usd(w.usdMicros),
      String(w.tokenCount),
      w.updatedAt ? time(w.updatedAt) : '',
    ]),
  ];
}

function holdingTable(s: Services): Table {
  const p = s.portfolio.portfolio(s.chainId);
  const labels = s.portfolio.labels();
  const row = (wallet: Address, symbol: string, name: string, contract: string, balance: string, value: string | null): string[] => [
    wallet,
    labels.get(wallet) ?? '',
    symbol,
    name,
    contract,
    balance,
    usd(value),
  ];
  return [
    ['Wallet', 'Label', 'Token', 'Token name', 'Contract address', 'Balance', 'USD value'],
    ...p.native.map((h) => row(h.wallet, 'BNB', 'BNB', '', formatBnb(BigInt(h.balance)), h.usdMicros)),
    ...p.tokens
      .filter((t) => !t.hidden)
      .flatMap((t) =>
        t.holders.map((h) => row(h.wallet, t.symbol, t.name, t.address, formatUnits(BigInt(h.balance), t.decimals), h.usdMicros)),
      ),
  ];
}

function txTable(s: Services): Table {
  const labels = { fund: 'Fund gas', transfer: 'Transfer token', sweep: 'Sweep BNB' };
  const { rows } = s.store.listTxs({ chainId: s.chainId, limit: 100_000, offset: 0 });
  return [
    ['Time', 'Type', 'From', 'To', 'Token', 'Amount', 'Gas fee (BNB)', 'Status', 'Tx hash', 'Error'],
    ...rows.map((t) => [
      time(t.createdAt),
      t.purpose === 'transfer' && t.token === null ? 'Transfer BNB' : labels[t.purpose],
      t.from,
      t.to,
      t.tokenSymbol ?? 'BNB',
      formatUnits(BigInt(t.amount), t.tokenDecimals ?? 18),
      t.fee === null ? '' : formatBnb(BigInt(t.fee)),
      t.status,
      t.hash,
      t.error ?? '',
    ]),
  ];
}
