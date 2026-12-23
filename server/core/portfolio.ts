/** Wallet list, token list, balance scans and the combined portfolio. */

import { setTimeout as delay } from 'node:timers/promises';
import { getAddress, isAddress } from 'viem';
import type {
  Address,
  ChainId,
  IndexerName,
  Portfolio,
  PortfolioToken,
  ScanState,
  TokenHolding,
  TokenInfo,
  TokenSource,
  WalletRow,
} from '../../shared/types.ts';
import type { BalanceQuery, ChainClient, TokenMetadata } from './chain.ts';
import { transaction } from './db.ts';
import type { Db } from './db.ts';
import { AppError, errorMessage } from './errors.ts';
import { fetchTokenList, INDEXERS, OPEN_EXPLORER_QUOTA, openBinance, openExplorer, SourceLimitError } from './indexers.ts';
import type { FetchLike, OpenSource } from './indexers.ts';
import { log, redact } from './logger.ts';
import { isCoinAsToken } from './networks.ts';
import type { NetworkDef } from './networks.ts';
import { fetchPrices } from './prices.ts';
import { mapLimit, RateLimiter, WindowQuota } from './sync.ts';
import type { QuotaWindow } from './sync.ts';
import { usdMicros } from './units.ts';

const NATIVE = 'native';
const PRICE_TTL_MS = 5 * 60_000;
/** Per-minute limits are waited out; on an hourly limit the scan stops and tells the user instead of hanging. */
const MAX_QUOTA_WAIT_MS = 65_000;
/** From this many wallets on a scan takes long, so partial results are shown. */
const SHOW_PROGRESS_FROM = 10;

interface TokenDbRow {
  chain_id: ChainId;
  address: Address;
  name: string;
  symbol: string;
  decimals: number;
  source: TokenSource;
  hidden: number;
  price_usd: string | null;
  price_source: string | null;
  price_updated_at: number | null;
}

interface BalanceDbRow {
  wallet: Address;
  token: string;
  amount: string;
  updated_at: number;
}

export interface PortfolioDeps {
  db: Db;
  chain: (chainId: ChainId) => ChainClient;
  network: (chainId: ChainId) => NetworkDef;
  apiKey: (name: IndexerName) => string | null;
  discovery: () => { usePancakeList: boolean; useIndexers: boolean };
  hasKey: (address: Address) => boolean;
  masterAddress: () => Address | null;
  fetchFn?: FetchLike;
  /** Default: true. */
  askBinance?: boolean;
  /** Shortens the limits of the free sources in tests. */
  openQuota?: readonly QuotaWindow[];
  limitPauseMs?: number;
}

/** A name with a link or a reward offer is almost always an airdropped scam token. */
export function looksSuspicious(name: string, symbol: string): boolean {
  const text = `${name} ${symbol}`;
  return (
    /https?:|www\.|t\.me|\b[a-z0-9-]+\.(com|org|net|io|xyz|app|site|top|club|info|vip|cc|live|gift|events?)\b/i.test(text) ||
    /\b(claim|airdrop|reward|voucher|visit|bonus|free|giveaway|swap at)\b/i.test(text)
  );
}

export class PortfolioService {
  readonly #d: PortfolioDeps;
  readonly #fetch: FetchLike;
  readonly #abort = new AbortController();
  readonly #openQuota: WindowQuota;
  /** Wallets imported while a scan is running; they are scanned right after it. */
  readonly #waiting = new Map<ChainId, Set<Address>>();
  #current: Promise<void> = Promise.resolve();
  #scan: ScanState = {
    running: false,
    phase: '',
    done: 0,
    total: 0,
    startedAt: null,
    finishedAt: null,
    error: null,
    warnings: [],
  };

  constructor(deps: PortfolioDeps) {
    this.#d = deps;
    const base = deps.fetchFn ?? ((url: string, init?: RequestInit) => fetch(url, init));
    this.#fetch = (url, init = {}) =>
      base(url, {
        ...init,
        // Never follow redirects: API keys and wallet addresses go only to the chosen host.
        redirect: 'error',
        signal: AbortSignal.any([this.#abort.signal, ...(init.signal ? [init.signal] : [])]),
      });
    this.#openQuota = new WindowQuota(deps.openQuota ?? OPEN_EXPLORER_QUOTA);
  }

  /** Stops the running scan when the app closes and waits until it releases the database. */
  async stop(): Promise<void> {
    this.#waiting.clear();
    this.#abort.abort();
    await this.#current;
  }

  get scanState(): ScanState {
    return this.#scan;
  }

  // ---------- Wallets ----------

  walletAddresses(): Address[] {
    return (this.#d.db.prepare('SELECT address FROM wallets ORDER BY position').all() as { address: Address }[]).map(
      (r) => r.address,
    );
  }

  hasWallet(address: Address): boolean {
    return this.#d.db.prepare('SELECT 1 AS x FROM wallets WHERE address = ?').get(address) !== undefined;
  }

  addWallets(entries: { address: Address; label: string }[]): void {
    const { db } = this.#d;
    const row = db.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM wallets').get() as { p: number };
    let position = row.p;
    const insert = db.prepare('INSERT INTO wallets (address, label, position, created_at) VALUES (?, ?, ?, ?)');
    transaction(db, () => {
      for (const e of entries) insert.run(e.address, e.label, ++position, Date.now());
    });
  }

  removeWallets(addresses: Address[]): void {
    const { db } = this.#d;
    transaction(db, () => {
      for (const a of addresses) {
        db.prepare('DELETE FROM wallets WHERE address = ?').run(a);
        db.prepare('DELETE FROM balances WHERE wallet = ?').run(a);
        db.prepare('DELETE FROM wallet_tokens WHERE wallet = ?').run(a);
        db.prepare('DELETE FROM wallet_scan WHERE wallet = ?').run(a);
        db.prepare('DELETE FROM wallet_discovery WHERE wallet = ?').run(a);
      }
    });
  }

  setLabel(address: Address, label: string): void {
    const r = this.#d.db.prepare('UPDATE wallets SET label = ? WHERE address = ?').run(label, address);
    if (r.changes === 0) throw new AppError('NOT_FOUND', 'Wallet not found', 404);
  }

  labels(): Map<Address, string> {
    const rows = this.#d.db.prepare('SELECT address, label FROM wallets').all() as { address: Address; label: string }[];
    return new Map(rows.map((r) => [r.address, r.label]));
  }

  listWallets(chainId: ChainId): WalletRow[] {
    const { db } = this.#d;
    const wallets = db
      .prepare(
        `SELECT w.address, w.label, s.updated_at, s.error FROM wallets w
         LEFT JOIN wallet_scan s ON s.wallet = w.address AND s.chain_id = ? ORDER BY w.position`,
      )
      .all(chainId) as { address: Address; label: string; updated_at: number | null; error: string | null }[];
    const byWallet = new Map<Address, BalanceDbRow[]>();
    for (const b of this.#balanceRows(chainId)) {
      const rows = byWallet.get(b.wallet);
      if (rows) rows.push(b);
      else byWallet.set(b.wallet, [b]);
    }
    const tokens = new Map(this.listTokens(chainId).map((t) => [t.address as string, t]));
    const nativePrice = this.nativePrice(chainId);
    const master = this.#d.masterAddress();

    return wallets.map((w, i) => {
      let usd: bigint | null = null;
      let bnb: string | null = null;
      let tokenCount = 0;
      for (const b of byWallet.get(w.address) ?? []) {
        const amount = BigInt(b.amount);
        if (b.token === NATIVE) {
          bnb = b.amount;
          if (nativePrice) usd = (usd ?? 0n) + usdMicros(amount, 18, nativePrice);
          continue;
        }
        const token = tokens.get(b.token);
        if (!token || token.hidden || amount === 0n) continue;
        tokenCount++;
        if (token.priceUsd) usd = (usd ?? 0n) + usdMicros(amount, token.decimals, token.priceUsd);
      }
      return {
        index: i + 1,
        address: w.address,
        label: w.label,
        hasKey: this.#d.hasKey(w.address),
        isMaster: w.address === master,
        bnb,
        usdMicros: usd?.toString() ?? null,
        tokenCount,
        updatedAt: w.updated_at,
        scanError: w.error,
      };
    });
  }

  // ---------- Token ----------

  listTokens(chainId: ChainId): TokenInfo[] {
    const rows = this.#d.db
      .prepare('SELECT * FROM tokens WHERE chain_id = ? ORDER BY created_at, address')
      .all(chainId) as unknown as TokenDbRow[];
    return rows.map(toTokenInfo);
  }

  getToken(chainId: ChainId, address: Address): TokenInfo | null {
    const row = this.#d.db.prepare('SELECT * FROM tokens WHERE chain_id = ? AND address = ?').get(chainId, address) as
      | TokenDbRow
      | undefined;
    return row ? toTokenInfo(row) : null;
  }

  /** Adds a token by contract address. Metadata is always read on-chain, typed data is not trusted. */
  async addCustomToken(chainId: ChainId, raw: string): Promise<TokenInfo> {
    if (!isAddress(raw, { strict: false })) throw new AppError('BAD_ADDRESS', 'Invalid contract address');
    const address = getAddress(raw);
    if (isCoinAsToken(chainId, address)) {
      const { nativeSymbol } = this.#d.network(chainId);
      throw new AppError('COIN_AS_TOKEN', `This contract is ${nativeSymbol} itself in the form of a token. Transfer ${nativeSymbol} instead`);
    }
    const chain = this.#d.chain(chainId);
    if (!(await chain.hasCode(address))) {
      throw new AppError('NOT_CONTRACT', 'This address is not a smart contract on the selected network');
    }
    const [meta] = await chain.tokenMetadata([address]);
    if (!meta) throw new AppError('NOT_TOKEN', 'The contract has no valid decimals(), so it is not a token');
    this.#saveTokens(chainId, [meta], 'custom');
    this.#d.db
      .prepare("UPDATE tokens SET hidden = 0, source = 'custom' WHERE chain_id = ? AND address = ?")
      .run(chainId, address);
    return this.getToken(chainId, address) as TokenInfo;
  }

  setHidden(chainId: ChainId, address: Address, hidden: boolean): void {
    this.#d.db
      .prepare('UPDATE tokens SET hidden = ? WHERE chain_id = ? AND address = ?')
      .run(hidden ? 1 : 0, chainId, address);
  }

  removeToken(chainId: ChainId, address: Address): void {
    const { db } = this.#d;
    transaction(db, () => {
      for (const table of ['balances', 'wallet_tokens']) {
        db.prepare(`DELETE FROM ${table} WHERE chain_id = ? AND token = ?`).run(chainId, address);
      }
      db.prepare('DELETE FROM tokens WHERE chain_id = ? AND address = ?').run(chainId, address);
    });
  }

  nativePrice(chainId: ChainId): string | null {
    // Coins of test networks have no real value, so they get no USD value.
    const row = this.#d.db.prepare('SELECT value FROM settings WHERE key = ?').get(`price:${chainId}`) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  // ---------- Portfolio ----------

  portfolio(chainId: ChainId): Portfolio {
    const nativePrice = this.nativePrice(chainId);
    const byToken = new Map<string, BalanceDbRow[]>();
    const managed = new Set(this.walletAddresses());
    for (const b of this.#balanceRows(chainId)) {
      if (!managed.has(b.wallet)) continue;
      const rows = byToken.get(b.token);
      if (rows) rows.push(b);
      else byToken.set(b.token, [b]);
    }
    const aggregate = (key: string, decimals: number, price: string | null): { total: bigint; holders: TokenHolding[] } => {
      let total = 0n;
      const holders: TokenHolding[] = [];
      for (const b of byToken.get(key) ?? []) {
        const amount = BigInt(b.amount);
        if (amount === 0n) continue;
        total += amount;
        holders.push({
          wallet: b.wallet,
          balance: b.amount,
          usdMicros: price ? usdMicros(amount, decimals, price).toString() : null,
          updatedAt: b.updated_at,
        });
      }
      return { total, holders };
    };

    const native = aggregate(NATIVE, 18, nativePrice);
    const tokens: PortfolioToken[] = this.listTokens(chainId).map((t) => {
      const { total, holders } = aggregate(t.address, t.decimals, t.priceUsd);
      return {
        ...t,
        total: total.toString(),
        totalUsdMicros: t.priceUsd ? usdMicros(total, t.decimals, t.priceUsd).toString() : null,
        holders,
      };
    });
    tokens.sort((a, b) => {
      const av = BigInt(a.totalUsdMicros ?? '-1');
      const bv = BigInt(b.totalUsdMicros ?? '-1');
      if (av !== bv) return av > bv ? -1 : 1;
      return b.holders.length - a.holders.length || a.symbol.localeCompare(b.symbol);
    });
    return {
      chainId,
      nativePriceUsd: nativePrice,
      nativeTotal: native.total.toString(),
      nativeUsdMicros: nativePrice ? usdMicros(native.total, 18, nativePrice).toString() : null,
      native: native.holders,
      tokens,
      coverage: this.#coverage(chainId),
    };
  }

  #coverage(chainId: ChainId): Portfolio['coverage'] {
    const row = this.#d.db
      .prepare(
        `SELECT COUNT(*) AS listed, COALESCE(SUM(d.truncated), 0) AS truncated
         FROM wallet_discovery d JOIN wallets w ON w.address = d.wallet WHERE d.chain_id = ?`,
      )
      .get(chainId) as { listed: number; truncated: number };
    return { listed: row.listed, truncated: row.truncated };
  }

  cachedBalance(chainId: ChainId, wallet: Address): { amount: string; updatedAt: number } | null {
    const row = this.#d.db
      .prepare('SELECT amount, updated_at FROM balances WHERE chain_id = ? AND wallet = ? AND token = ?')
      .get(chainId, wallet, NATIVE) as { amount: string; updated_at: number } | undefined;
    return row ? { amount: row.amount, updatedAt: row.updated_at } : null;
  }

  // ---------- Scan ----------

  /** Runs in the background. `discover` = look for new tokens, otherwise only refresh the known ones. */
  startScan(chainId: ChainId, options: { discover: boolean; wallets?: Address[] }): void {
    if (this.#scan.running) throw new AppError('SCAN_RUNNING', 'A balance scan is running, please wait', 409);
    void this.scan(chainId, options).catch((err: unknown) => log.warn(`Balance scan failed: ${errorMessage(err)}`));
  }

  /** Wallets whose balances were never read on this network. */
  neverScanned(chainId: ChainId): Address[] {
    const rows = this.#d.db
      .prepare('SELECT address FROM wallets WHERE address NOT IN (SELECT wallet FROM wallet_scan WHERE chain_id = ?) ORDER BY position')
      .all(chainId) as { address: Address }[];
    return rows.map((r) => r.address);
  }

  /** Scans wallets that were just imported. Queues them when another scan is running, so none is missed. */
  scanNewWallets(chainId: ChainId, wallets: Address[]): void {
    if (!this.#scan.running) {
      this.startScan(chainId, { discover: true, wallets });
      return;
    }
    const queued = this.#waiting.get(chainId) ?? new Set<Address>();
    for (const w of wallets) queued.add(w);
    this.#waiting.set(chainId, queued);
  }

  #scanWaiting(): void {
    const [next] = this.#waiting;
    if (!next || this.#scan.running || this.#abort.signal.aborted) return;
    const [chainId, queued] = next;
    this.#waiting.delete(chainId);
    const wallets = [...queued].filter((w) => this.hasWallet(w));
    if (wallets.length > 0) this.startScan(chainId, { discover: true, wallets });
    else this.#scanWaiting();
  }

  scan(chainId: ChainId, options: { discover: boolean; wallets?: Address[] }): Promise<void> {
    if (this.#scan.running || this.#abort.signal.aborted) return Promise.resolve();
    const run = this.#runScan(chainId, options);
    this.#current = run.catch(() => undefined);
    return run.finally(() => this.#scanWaiting());
  }

  async #runScan(chainId: ChainId, options: { discover: boolean; wallets?: Address[] }): Promise<void> {
    const state: ScanState = {
      running: true,
      phase: 'Preparing',
      done: 0,
      total: 0,
      startedAt: Date.now(),
      finishedAt: null,
      error: null,
      warnings: [],
    };
    this.#scan = state;
    const master = this.#d.masterAddress();
    const wallets = options.wallets ?? [...new Set([...this.walletAddresses(), ...(master ? [master] : [])])];
    try {
      await this.#ensureDefaultTokens(chainId, state);
      if (options.discover) await this.#discover(chainId, wallets, state);
      await this.refreshBalances(chainId, wallets, state);
      await this.#refreshPrices(chainId, state);
    } catch (err) {
      // Closing the app halfway is not an error of the wallet.
      if (this.#abort.signal.aborted) return;
      state.error = errorMessage(err);
      const mark = this.#d.db.prepare(
        `INSERT INTO wallet_scan (chain_id, wallet, updated_at, error) VALUES (?, ?, NULL, ?)
         ON CONFLICT (chain_id, wallet) DO UPDATE SET error = excluded.error`,
      );
      for (const w of wallets) mark.run(chainId, w, state.error);
    } finally {
      state.running = false;
      state.finishedAt = Date.now();
      state.phase = state.error ? 'Failed' : 'Done';
    }
  }

  async #ensureDefaultTokens(chainId: ChainId, state: ScanState): Promise<void> {
    const known = new Set(this.listTokens(chainId).map((t) => t.address));
    const missing = this.#d.network(chainId).defaultTokens.filter((a) => !known.has(a));
    if (missing.length === 0) return;
    state.phase = 'Loading popular tokens';
    const metas = await this.#d.chain(chainId).tokenMetadata(missing);
    this.#saveTokens(chainId, metas.filter((m) => m !== null), 'default');
  }

  async #discover(chainId: ChainId, wallets: Address[], state: ScanState): Promise<void> {
    const { usePancakeList, useIndexers } = this.#d.discovery();
    const chain = this.#d.chain(chainId);
    const network = this.#d.network(chainId);
    const { list, open, binance } = network.sources;
    /** Wallets fully listed by an indexer with the user's own API key in this scan; the free sources are not asked. */
    const listed = new Set<Address>();

    const indexers = useIndexers
      ? INDEXERS.filter((ix) => ix.supports(network)).flatMap((ix) => {
          const key = this.#d.apiKey(ix.name);
          return key ? [{ ix, key }] : [];
        })
      : [];
    if (!useIndexers && open) {
      state.warnings.push(
        'External data sources are off, so less common tokens will not appear on their own. Turn them on in Settings, under Find tokens in wallets.',
      );
    }
    for (const { ix, key } of indexers) {
      state.phase = `Looking for tokens with ${ix.title}`;
      state.done = 0;
      state.total = wallets.length;
      let failures = 0;
      let firstError = '';
      const limiter = ix.requestsPerSecond ? new RateLimiter(ix.requestsPerSecond) : null;
      await mapLimit(wallets, 3, async (wallet) => {
        this.#abort.signal.throwIfAborted();
        try {
          await limiter?.take();
          const found = await ix.discover(wallet, network, key, this.#fetch);
          await this.#linkTokens(chainId, chain, wallet, found, 'indexer');
          const truncated = found.length >= (ix.maxTokens ?? Infinity);
          this.#markListed(chainId, wallet, truncated);
          listed.add(wallet);
          if (truncated) state.warnings.push(`${ix.title} returned only ${ix.maxTokens} tokens for wallet ${wallet}. Some tokens may be missing.`);
        } catch (err) {
          failures++;
          firstError ||= withoutKey(errorMessage(err), key);
        }
        state.done++;
      });
      if (failures > 0) {
        state.warnings.push(`${ix.title} failed for ${failures}/${wallets.length} wallets: ${firstError}`);
      }
    }

    // A Master Gas Wallet outside the managed list is not shown in the portfolio, so its address is not sent out.
    const remaining = useIndexers && open ? wallets.filter((w) => !listed.has(w) && this.hasWallet(w)) : [];
    const { askBinance = true } = this.#d;
    const binanceProblem = askBinance && binance && remaining.length > 0 ? await this.#askBinance(chainId, chain, remaining, state) : null;

    if (usePancakeList && list) {
      state.phase = `Checking the ${list.title}`;
      state.done = 0;
      try {
        const candidates = (await fetchTokenList(list, chainId, this.#fetch)).filter((a) => !isCoinAsToken(chainId, a));
        const queries: BalanceQuery[] = wallets.flatMap((wallet) => candidates.map((token) => ({ wallet, token })));
        state.total = queries.length;
        const balances = await chain.balances(queries, (n) => {
          state.done = n;
        });
        const perWallet = new Map<Address, Address[]>();
        queries.forEach((q, i) => {
          if (!q.token || (balances[i] ?? 0n) === 0n) return;
          perWallet.set(q.wallet, [...(perWallet.get(q.wallet) ?? []), q.token]);
        });
        for (const [wallet, tokens] of perWallet) await this.#linkTokens(chainId, chain, wallet, tokens, 'list');
      } catch (err) {
        state.warnings.push(`Could not check the ${list.title}: ${errorMessage(err)}`);
      }
    }

    if (!network.isTest && !open && listed.size === 0) {
      state.warnings.push(
        INDEXERS.some((ix) => ix.supports(network))
          ? `Only well-known tokens are found on ${network.name} without an API key. To find all of them, enter a Moralis or Ankr API key in Settings, or add a contract address on the Token portfolio page.`
          : `Only well-known tokens are found on ${network.name}. If a token is missing, add its contract address on the Token portfolio page.`,
      );
    }

    // This source is rate limited, so it runs last: known balances appear first, unknown tokens follow wallet by wallet.
    if (open && remaining.length > 0) {
      if (remaining.length > SHOW_PROGRESS_FROM) await this.refreshBalances(chainId, wallets, state);
      const complete = await this.#askExplorer(openExplorer(open), chainId, chain, remaining, state);
      if (binanceProblem && !complete) state.warnings.push(binanceProblem);
    }
  }

  /** Returns a warning if some wallets failed. Worth reporting only when the block explorer could not list everything either. */
  async #askBinance(chainId: ChainId, chain: ChainClient, wallets: Address[], state: ScanState): Promise<string | null> {
    state.phase = `Finding tokens with ${openBinance.title}`;
    state.done = 0;
    state.total = wallets.length;
    const limiter = new RateLimiter(5);
    let failures = 0;
    let firstError = '';
    await mapLimit(wallets, 2, async (wallet) => {
      this.#abort.signal.throwIfAborted();
      try {
        await limiter.take();
        await this.#linkTokens(chainId, chain, wallet, await openBinance.discover(wallet, this.#fetch), 'indexer');
      } catch (err) {
        failures++;
        firstError ||= errorMessage(err);
      }
      state.done++;
    });
    return failures > 0 ? `${openBinance.title} failed for ${failures}/${wallets.length} wallets: ${firstError}` : null;
  }

  /** Lists every token of each wallet with the free source, within its limits. Returns true when every list is complete. */
  async #askExplorer(source: OpenSource, chainId: ChainId, chain: ChainClient, wallets: Address[], state: ScanState): Promise<boolean> {
    const { title, maxTokens = Infinity } = source;
    const checkedAt = new Map(
      (
        this.#d.db.prepare('SELECT wallet, checked_at FROM wallet_discovery WHERE chain_id = ?').all(chainId) as {
          wallet: Address;
          checked_at: number;
        }[]
      ).map((r) => [r.wallet, r.checked_at]),
    );
    // Wallets never checked go first, then the oldest: if the quota runs out, the next scan continues with the rest.
    const queue = [...wallets].sort((a, b) => (checkedAt.get(a) ?? 0) - (checkedAt.get(b) ?? 0));
    const phase = `Listing every token in the wallets with ${title}`;
    state.phase = phase;
    state.done = 0;
    state.total = queue.length;

    let failures = 0;
    let successes = 0;
    let truncated = 0;
    let firstError = '';
    let retriedLimit = false;
    let stoppedAt: { left: number; waitMs: number } | null = null;
    for (let i = 0; i < queue.length; ) {
      const wallet = queue[i] as Address;
      if (!this.hasWallet(wallet)) {
        i++;
        state.done++;
        continue;
      }
      const waitMs = this.#openQuota.waitMs();
      if (waitMs > MAX_QUOTA_WAIT_MS) {
        stoppedAt = { left: queue.length - i, waitMs };
        break;
      }
      if (waitMs > 3_000) state.phase = `${phase}: waiting ${Math.ceil(waitMs / 1000)} s because the free source allows 20 wallets per minute`;
      await delay(waitMs, undefined, { signal: this.#abort.signal });
      state.phase = phase;
      this.#openQuota.take();
      try {
        const found = await source.discover(wallet, this.#fetch);
        await this.#linkTokens(chainId, chain, wallet, found, 'indexer');
        this.#markListed(chainId, wallet, found.length >= maxTokens);
        if (found.length >= maxTokens) truncated++;
        successes++;
        retriedLimit = false;
        // Show the tokens of this wallet right away. A failed read here is fine, the end of the scan reads everything again.
        if (found.length > 0 && queue.length > SHOW_PROGRESS_FROM) {
          await this.refreshBalances(chainId, [wallet]).catch(() => undefined);
        }
      } catch (err) {
        this.#abort.signal.throwIfAborted();
        if (err instanceof SourceLimitError) {
          // The app was just reopened, or another computer on this network uses the source: wait one minute and retry once.
          if (retriedLimit) {
            stoppedAt = { left: queue.length - i, waitMs: 3_600_000 };
            break;
          }
          retriedLimit = true;
          this.#openQuota.block(this.#d.limitPauseMs ?? 61_000);
          continue;
        }
        failures++;
        firstError ||= errorMessage(err);
        if (successes === 0 && failures >= 3) {
          failures += queue.length - i - 1;
          break;
        }
      }
      i++;
      state.done++;
    }

    if (failures > 0) state.warnings.push(`${title} failed for ${failures}/${queue.length} wallets: ${firstError}`);
    if (stoppedAt) {
      state.warnings.push(
        `Wallets not yet checked for new tokens: ${stoppedAt.left}. The free quota of ${title} is used up (100 wallets per hour). Click Scan tokens again in about ${Math.ceil(stoppedAt.waitMs / 60_000)} min to continue, or enter a free ${title} API key in Settings to scan everything in one go.`,
      );
    }
    if (truncated > 0) {
      state.warnings.push(
        `Wallets with ${maxTokens} tokens or more: ${truncated}. The free version of ${title} returns only ${maxTokens} tokens per wallet, so some tokens without a price may be missing. Enter a free ${title} API key in Settings to get up to 1,000 tokens per wallet.`,
      );
    }
    return failures === 0 && truncated === 0 && stoppedAt === null;
  }

  #markListed(chainId: ChainId, wallet: Address, truncated: boolean): void {
    this.#d.db
      .prepare('INSERT OR REPLACE INTO wallet_discovery (chain_id, wallet, checked_at, truncated) VALUES (?, ?, ?, ?)')
      .run(chainId, wallet, Date.now(), truncated ? 1 : 0);
  }

  async #linkTokens(
    chainId: ChainId,
    chain: ChainClient,
    wallet: Address,
    tokens: Address[],
    source: TokenSource,
  ): Promise<void> {
    const unknown = tokens.filter((t) => !this.getToken(chainId, t) && !isCoinAsToken(chainId, t));
    if (unknown.length > 0) {
      const metas = await chain.tokenMetadata(unknown);
      this.#saveTokens(chainId, metas.filter((m) => m !== null), source);
    }
    const link = this.#d.db.prepare('INSERT OR IGNORE INTO wallet_tokens (chain_id, wallet, token) VALUES (?, ?, ?)');
    transaction(this.#d.db, () => {
      for (const t of tokens) if (this.getToken(chainId, t)) link.run(chainId, wallet, t);
    });
  }

  /** Reads the balances of known tokens again, directly from the blockchain. */
  async refreshBalances(chainId: ChainId, wallets: Address[], state?: ScanState): Promise<void> {
    const { db } = this.#d;
    // Default and user-added tokens are checked for every wallet; indexer tokens only for the wallets concerned.
    const global = this.listTokens(chainId).filter((t) => t.source === 'default' || t.source === 'custom');
    const linked = db.prepare('SELECT token FROM wallet_tokens WHERE chain_id = ? AND wallet = ?');
    const queries: BalanceQuery[] = [];
    for (const wallet of wallets) {
      const tokens = new Set<Address>(global.map((t) => t.address));
      for (const r of linked.all(chainId, wallet) as { token: Address }[]) tokens.add(r.token);
      queries.push({ wallet, token: null }, ...[...tokens].map((token) => ({ wallet, token })));
    }
    if (state) {
      state.phase = 'Reading on-chain balances';
      state.done = 0;
      state.total = queries.length;
    }
    const values = await this.#d.chain(chainId).balances(queries, (n) => {
      if (state) state.done = n;
    });
    this.#saveBalances(chainId, queries, values);
  }

  /** Quick update of the coin and one token for one wallet, used right after a transaction is confirmed. */
  async refreshPair(chainId: ChainId, wallet: Address, token: Address | null): Promise<void> {
    const queries: BalanceQuery[] = [{ wallet, token: null }, ...(token ? [{ wallet, token }] : [])];
    const values = await this.#d.chain(chainId).balances(queries);
    this.#saveBalances(chainId, queries, values);
    // This wallet received the token for the first time: remember it, so later refreshes keep reading its balance.
    if (token && (values[1] ?? 0n) > 0n) {
      this.#d.db
        .prepare('INSERT OR IGNORE INTO wallet_tokens (chain_id, wallet, token) VALUES (?, ?, ?)')
        .run(chainId, wallet, token);
    }
  }

  #saveBalances(chainId: ChainId, queries: BalanceQuery[], values: (bigint | null)[]): void {
    const { db } = this.#d;
    const now = Date.now();
    const upsert = db.prepare(
      'INSERT OR REPLACE INTO balances (chain_id, wallet, token, amount, updated_at) VALUES (?, ?, ?, ?, ?)',
    );
    const scanned = db.prepare(
      'INSERT OR REPLACE INTO wallet_scan (chain_id, wallet, updated_at, error) VALUES (?, ?, ?, ?)',
    );
    const failures = new Map<Address, number>();
    transaction(db, () => {
      queries.forEach((q, i) => {
        const value = values[i];
        // When a read fails, keep the old balance and report the error. Never overwrite it with 0.
        if (value === null || value === undefined) failures.set(q.wallet, (failures.get(q.wallet) ?? 0) + 1);
        else {
          failures.set(q.wallet, failures.get(q.wallet) ?? 0);
          upsert.run(chainId, q.wallet, q.token ?? NATIVE, value.toString(), now);
        }
      });
      for (const [wallet, n] of failures) {
        scanned.run(chainId, wallet, now, n > 0 ? `Tokens that could not be read: ${n} (keeping the old balances)` : null);
      }
    });
  }

  async #refreshPrices(chainId: ChainId, state: ScanState): Promise<void> {
    const { prices } = this.#d.network(chainId).sources;
    if (!prices) return;
    const { db } = this.#d;
    const held = new Set(
      (
        db
          .prepare("SELECT DISTINCT token FROM balances WHERE chain_id = ? AND token <> 'native' AND amount <> '0'")
          .all(chainId) as { token: string }[]
      ).map((r) => r.token),
    );
    const now = Date.now();
    const stale = this.listTokens(chainId).filter(
      (t) => held.has(t.address) && (t.priceUpdatedAt === null || now - t.priceUpdatedAt > PRICE_TTL_MS),
    );
    state.phase = 'Updating prices';
    const result = await fetchPrices(stale.map((t) => t.address), prices, this.#fetch);
    state.warnings.push(...result.warnings);
    const save = db.prepare(
      'UPDATE tokens SET price_usd = ?, price_source = ?, price_updated_at = ? WHERE chain_id = ? AND address = ?',
    );
    transaction(db, () => {
      if (result.native) {
        db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(`price:${chainId}`, result.native.usd);
      }
      for (const t of stale) {
        const quote = result.tokens.get(t.address);
        // No new price: delete the old one only if the API really answered, so a network error does not lose prices.
        if (quote) save.run(quote.usd, quote.source, now, chainId, t.address);
        else if (result.warnings.length === 0) save.run(null, null, now, chainId, t.address);
      }
    });
  }

  #saveTokens(chainId: ChainId, metas: TokenMetadata[], source: TokenSource): void {
    const insert = this.#d.db.prepare(
      `INSERT INTO tokens (chain_id, address, name, symbol, decimals, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (chain_id, address) DO UPDATE SET name = excluded.name, symbol = excluded.symbol, decimals = excluded.decimals`,
    );
    for (const m of metas) insert.run(chainId, m.address, m.name, m.symbol, m.decimals, source, Date.now());
  }

  #balanceRows(chainId: ChainId): BalanceDbRow[] {
    return this.#d.db
      .prepare('SELECT wallet, token, amount, updated_at FROM balances WHERE chain_id = ?')
      .all(chainId) as unknown as BalanceDbRow[];
  }
}

/** Providers may repeat the API key in their own error message. */
function withoutKey(message: string, key: string): string {
  return redact([key, encodeURIComponent(key)].reduce((m, secret) => m.replaceAll(secret, '***'), message));
}

function toTokenInfo(r: TokenDbRow): TokenInfo {
  return {
    chainId: r.chain_id,
    address: r.address,
    name: r.name,
    symbol: r.symbol,
    decimals: r.decimals,
    source: r.source,
    hidden: r.hidden === 1,
    suspicious: looksSuspicious(r.name, r.symbol),
    priceUsd: r.price_usd,
    priceSource: r.price_source,
    priceUpdatedAt: r.price_updated_at,
  };
}
