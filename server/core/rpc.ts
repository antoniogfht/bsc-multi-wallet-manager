import type { Hex } from 'viem';
import type { ChainId, RpcEndpointStatus } from '../../shared/types.ts';
import { AppError, errorMessage } from './errors.ts';
import { redact } from './logger.ts';
import { RateLimiter, sleep } from './sync.ts';

/** An error from the node with a business meaning (revert, not enough funds...); another endpoint would say the same. */
export class RpcCallError extends Error {
  readonly code: number;
  readonly data: string | null;
  constructor(message: string, code: number, data: string | null) {
    super(redact(message));
    this.name = 'RpcCallError';
    this.code = code;
    this.data = data;
  }
}

/** No endpoint could answer (timeout, rate limit, no network). */
export class RpcUnavailableError extends AppError {
  constructor(detail: string) {
    super('RPC_UNAVAILABLE', `Could not connect to any RPC: ${redact(detail)}`, 502);
    this.name = 'RpcUnavailableError';
  }
}

export type BroadcastResult =
  | { kind: 'accepted' }
  /** Every node clearly refused: the transaction is certainly not in any mempool. */
  | { kind: 'rejected'; reason: RejectReason; message: string }
  /** Some node did not answer: the transaction MAY have been broadcast. It must be tracked by hash. */
  | { kind: 'ambiguous'; message: string };

export type RejectReason = 'nonce_too_low' | 'replacement' | 'insufficient_funds' | 'underpriced' | 'other';

interface Endpoint {
  url: string;
  label: string;
  custom: boolean;
  limiter: RateLimiter;
  verified: boolean;
  wrongChain: boolean;
  cooldownUntil: number;
  failures: number;
  latencyMs: number | null;
  error: string | null;
}

export interface RpcPoolOptions {
  chainId: ChainId;
  urls: { url: string; custom: boolean }[];
  timeoutMs: number;
  requestsPerSecond: number;
}

const TRANSIENT_RE =
  /rate.?limit|too many|free plan|upgrade|capacity|quota|timeout|timed out|temporar|unavailable|internal error|header not found|unknown block|block not found|missing trie|state .*not available|not supported|method not found|does not exist\/is not available|unauthorized|api key|overloaded|busy/i;

const NOT_PROCESSED_RE = /rate.?limit|too many|free plan|upgrade|quota|unauthorized|api key|not supported|method not found/i;

function isTransient(code: number, message: string): boolean {
  if (code === 3 || /revert/i.test(message)) return false;
  if ([-32005, -32601, -32603, -32016, -32097, 429].includes(code)) return true;
  return TRANSIENT_RE.test(message);
}

export function endpointLabel(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid url';
  }
}

/** Far more than any honest answer: the balances of thousands of tokens take less than 1 MB. */
const MAX_ANSWER_BYTES = 10 * 1024 * 1024;

/** Reads an answer up to a limit. Without it, an RPC that never stops sending fills the memory until the timeout. */
async function readAnswer(res: Response): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  const reader = res.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_ANSWER_BYTES) {
      // Not awaited: this server may never confirm that it stopped.
      reader.cancel().catch(() => undefined);
      throw new Error('The response is too large');
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/** Only HTTPS is allowed; plain HTTP is only for a node on this computer. */
export function assertRpcUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new AppError('BAD_RPC_URL', 'Invalid RPC URL');
  }
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback)) {
    throw new AppError('BAD_RPC_URL', `RPC ${u.host} must use https://`);
  }
  if (u.username || u.password) {
    throw new AppError('BAD_RPC_URL', 'The RPC URL must not contain user:password');
  }
  return u.toString();
}

export class RpcPool {
  readonly chainId: ChainId;
  readonly #endpoints: Endpoint[];
  readonly #timeoutMs: number;
  readonly #abort = new AbortController();
  #id = 0;

  constructor(options: RpcPoolOptions) {
    this.chainId = options.chainId;
    this.#timeoutMs = options.timeoutMs;
    this.#endpoints = options.urls.map(({ url, custom }) => ({
      url,
      label: endpointLabel(url),
      custom,
      limiter: new RateLimiter(options.requestsPerSecond),
      verified: false,
      wrongChain: false,
      cooldownUntil: 0,
      failures: 0,
      latencyMs: null,
      error: null,
    }));
  }

  /**
   * Cuts every pending request and refuses new ones. Used when wallets are locked or the app closes,
   * so a dead RPC cannot keep private keys in RAM.
   */
  abort(): void {
    this.#abort.abort();
  }

  get aborted(): boolean {
    return this.#abort.signal.aborted;
  }

  /** Read call with failover. Business errors are thrown at once, infrastructure errors move to the next endpoint. */
  async request(method: string, params: unknown[] = []): Promise<unknown> {
    if (method === 'eth_sendRawTransaction') throw new Error('Use broadcast()');
    let lastError = 'no RPC configured';
    for (let round = 0; round < 3; round++) {
      if (round > 0) await sleep(300 * 2 ** round);
      for (const ep of this.#ordered()) {
        if (this.aborted) throw new RpcUnavailableError('connection closed');
        try {
          await this.#verify(ep);
          const result = await this.#call(ep, method, params);
          ep.failures = 0;
          ep.error = null;
          return result;
        } catch (err) {
          if (err instanceof RpcCallError && !isTransient(err.code, err.message)) throw err;
          lastError = `${ep.label}: ${errorMessage(err)}`;
          this.#penalize(ep, err);
        }
      }
    }
    throw new RpcUnavailableError(lastError);
  }

  /** Asks every healthy endpoint; used to be sure that a receipt really does not exist. */
  async requestAll(method: string, params: unknown[] = []): Promise<{ results: unknown[]; failures: number }> {
    const settled = await Promise.allSettled(
      this.#endpoints
        .filter((e) => !e.wrongChain)
        .map(async (ep) => {
          await this.#verify(ep);
          return this.#call(ep, method, params);
        }),
    );
    const results = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value as unknown);
    return { results, failures: settled.length - results.length };
  }

  /**
   * Broadcasts a signed transaction. Safe to repeat, because the same raw tx always has the same hash and nonce.
   * Concludes `rejected` only when NO endpoint stayed silent.
   */
  async broadcast(raw: Hex): Promise<BroadcastResult> {
    let rejected: { reason: RejectReason; message: string } | null = null;
    let silent: string | null = null;
    for (const ep of this.#ordered()) {
      try {
        await this.#verify(ep);
      } catch (err) {
        // The raw tx was never sent to this endpoint, so it adds no doubt.
        this.#penalize(ep, err);
        continue;
      }
      try {
        await this.#call(ep, 'eth_sendRawTransaction', [raw]);
        return { kind: 'accepted' };
      } catch (err) {
        if (err instanceof RpcCallError) {
          if (/already known|already imported|known transaction|already exists/i.test(err.message)) {
            return { kind: 'accepted' };
          }
          if (isTransient(err.code, err.message)) {
            // Rate limit / no permission: the node refused before processing, so the tx was certainly not broadcast.
            if (!NOT_PROCESSED_RE.test(err.message) && ![-32005, -32601, 429].includes(err.code)) {
              silent = err.message;
            }
            this.#penalize(ep, err);
            continue;
          }
          const next = { reason: classifyReject(err.message), message: err.message };
          // "nonce too low" says the most: this very tx may already have been mined.
          if (!rejected || next.reason === 'nonce_too_low') rejected = next;
          continue;
        }
        silent = errorMessage(err);
        this.#penalize(ep, err);
      }
    }
    if (silent !== null) return { kind: 'ambiguous', message: redact(silent) };
    if (rejected) return { kind: 'rejected', ...rejected };
    return { kind: 'rejected', reason: 'other', message: 'No RPC is available to broadcast the transaction' };
  }

  async probe(): Promise<{ endpoints: RpcEndpointStatus[]; blockNumber: bigint | null }> {
    let best: bigint | null = null;
    const endpoints = await Promise.all(
      this.#endpoints.map(async (ep): Promise<RpcEndpointStatus> => {
        const base = { label: ep.label, custom: ep.custom };
        try {
          await this.#verify(ep);
          const block = BigInt((await this.#call(ep, 'eth_blockNumber', [])) as string);
          if (best === null || block > best) best = block;
          ep.failures = 0;
          ep.cooldownUntil = 0;
          ep.error = null;
          return { ...base, healthy: true, latencyMs: ep.latencyMs, blockNumber: block.toString(), error: null };
        } catch (err) {
          this.#penalize(ep, err);
          return { ...base, healthy: false, latencyMs: null, blockNumber: null, error: ep.error };
        }
      }),
    );
    return { endpoints, blockNumber: best };
  }

  #ordered(): Endpoint[] {
    const now = performance.now();
    const usable = this.#endpoints.filter((e) => !e.wrongChain);
    const ready = usable.filter((e) => e.cooldownUntil <= now);
    const cooling = usable.filter((e) => e.cooldownUntil > now).sort((a, b) => a.cooldownUntil - b.cooldownUntil);
    return [...ready, ...cooling];
  }

  /** Permanently refuses an endpoint with a wrong chain ID: a bad RPC setting can never lead to signing for another network. */
  async #verify(ep: Endpoint): Promise<void> {
    if (ep.wrongChain) throw new Error(ep.error ?? 'Wrong chain ID');
    if (ep.verified) return;
    const id = Number(await this.#call(ep, 'eth_chainId', []));
    if (id !== this.chainId) {
      ep.wrongChain = true;
      ep.error = `Wrong network: the RPC returned chain ID ${id}, expected ${this.chainId}`;
      throw new Error(ep.error);
    }
    ep.verified = true;
  }

  #penalize(ep: Endpoint, err: unknown): void {
    ep.failures += 1;
    if (!ep.wrongChain) ep.error = redact(errorMessage(err)).slice(0, 200);
    ep.cooldownUntil = performance.now() + Math.min(1000 * 2 ** ep.failures, 30_000);
  }

  async #call(ep: Endpoint, method: string, params: unknown[]): Promise<unknown> {
    await ep.limiter.take();
    const started = performance.now();
    const res = await fetch(ep.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.#id, method, params }),
      signal: AbortSignal.any([AbortSignal.timeout(this.#timeoutMs), this.#abort.signal]),
      redirect: 'error',
    });
    const body = await readAnswer(res);
    ep.latencyMs = Math.round(performance.now() - started);
    let parsed: { result?: unknown; error?: { code?: number; message?: string; data?: unknown } };
    try {
      // `null` is valid JSON too.
      parsed = (JSON.parse(body) ?? {}) as typeof parsed;
    } catch {
      throw new Error(`HTTP ${res.status}, the response is not JSON`);
    }
    if (parsed.error) {
      const { code = -32000, message = 'Unknown RPC error', data } = parsed.error;
      throw new RpcCallError(message, res.status === 429 ? 429 : code, typeof data === 'string' ? data : null);
    }
    if (!res.ok || parsed.result === undefined) throw new Error(`HTTP ${res.status}, the response has no result`);
    return parsed.result;
  }
}

export function classifyReject(message: string): RejectReason {
  if (/nonce too low|nonce is too low|old nonce|invalid nonce/i.test(message)) return 'nonce_too_low';
  if (/replacement|underpriced.*replace/i.test(message)) return 'replacement';
  if (/insufficient funds/i.test(message)) return 'insufficient_funds';
  if (/underpriced|gas price (too low|below)|fee too low|less than/i.test(message)) return 'underpriced';
  return 'other';
}
