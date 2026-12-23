/** Wires the parts of the app together. Separate from HTTP, so tests can call it directly. */

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { getAddress } from 'viem';
import { APP_VERSION } from '../shared/constants.ts';
import type {
  Address,
  AppState,
  ChainId,
  ImportResult,
  IndexerName,
  NetworkCandidate,
  NetworkInfo,
  NetworkStatus,
  SecretStatus,
  Settings,
} from '../shared/types.ts';
import type { Config } from './config.ts';
import { ChainClient } from './core/chain.ts';
import { checkedDetails, knownNetwork, mayHoldKey, parseSaved, priceCeiling, readChainId, toDefinition } from './core/customNetworks.ts';
import type { NetworkDetails } from './core/customNetworks.ts';
import { openDb } from './core/db.ts';
import type { Db } from './core/db.ts';
import { Engine } from './core/engine.ts';
import { AppError, errorMessage } from './core/errors.ts';
import { detectFeeModel } from './core/fees.ts';
import { INDEXERS } from './core/indexers.ts';
import type { FetchLike } from './core/indexers.ts';
import { JobStore } from './core/jobStore.ts';
import { isPublicTestAddress, isWeakKey, MAX_IMPORT_LINES, parseKeyList, wipeParsed } from './core/keyImport.ts';
import { log } from './core/logger.ts';
import { buildNetworks } from './core/networks.ts';
import type { FeeModel, NetworkDef } from './core/networks.ts';
import { Planner, PUBLIC_MASTER_REASON } from './core/planner.ts';
import { PortfolioService } from './core/portfolio.ts';
import { assertRpcUrl, RpcPool } from './core/rpc.ts';
import { SettingsStore } from './core/settings.ts';
import { Vault } from './core/vault.ts';
import type { VaultOptions } from './core/vault.ts';
import { repeat, sleep } from './core/sync.ts';
import type { QuotaWindow } from './core/sync.ts';
import { usdMicros } from './core/units.ts';

const MAX_OWN_NETWORKS = 50;
const INDEXER_NAMES: readonly IndexerName[] = ['moralis', 'ankr', 'nodereal', 'binplorer'];

export interface ServiceOptions {
  dbPath?: string;
  vault?: VaultOptions;
  fetchFn?: FetchLike;
  pollMs?: number;
  openQuota?: readonly QuotaWindow[];
  limitPauseMs?: number;
  /** Offers only these built-in networks. Default: all of them. */
  chains?: readonly ChainId[];
  /** Whether the user may add networks and RPCs. Default: yes. The web version can reach only a fixed list of servers. */
  ownNetworks?: boolean;
  /** Whether Binance Web3 may be asked for tokens. Default: yes. A web page cannot reach it. */
  askBinance?: boolean;
}

export class Services {
  readonly db: Db;
  readonly vault: Vault;
  readonly settings: SettingsStore;
  readonly portfolio: PortfolioService;
  readonly store: JobStore;
  readonly planner: Planner;
  readonly engine: Engine;
  readonly networks: Map<ChainId, NetworkDef>;
  readonly ownNetworks: boolean;
  readonly #askBinance: boolean;
  /** Process identity and CSRF token, new on every start. */
  readonly instanceId = randomBytes(12).toString('hex');
  readonly csrfToken = randomBytes(32).toString('hex');

  readonly #config: Config;
  readonly #chains = new Map<ChainId, ChainClient>();
  #networkStatus: NetworkStatus = { connected: false, blockNumber: null, gasPrice: null, checkedAt: null, endpoints: [] };
  #probing: Promise<void> | null = null;
  #lastActivity = Date.now();
  #timers: NodeJS.Timeout[] = [];

  constructor(config: Config, options: ServiceOptions = {}) {
    this.#config = config;
    const networks = buildNetworks(config.localRpcUrl);
    this.networks = new Map([...networks].filter(([id]) => options.chains?.includes(id) ?? true));
    this.db = openDb(options.dbPath ?? join(config.dataDir, 'app.db'));
    this.vault = new Vault(this.db, options.vault);
    this.ownNetworks = options.ownNetworks ?? true;
    this.#askBinance = options.askBinance ?? true;
    this.settings = new SettingsStore(this.db, this.networks);
    this.#loadOwnNetworks();
    const chain = (id: ChainId): ChainClient => this.chain(id);
    const network = (id: ChainId): NetworkDef => this.network(id);
    const hasKey = (a: Address): boolean => this.vault.has(a);
    this.portfolio = new PortfolioService({
      db: this.db,
      chain,
      network,
      apiKey: (name) => this.#apiKey(name),
      discovery: () => this.settings.get().discovery,
      hasKey,
      masterAddress: () => this.settings.masterAddress(),
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
      ...(options.askBinance === undefined ? {} : { askBinance: options.askBinance }),
      ...(options.openQuota ? { openQuota: options.openQuota } : {}),
      ...(options.limitPauseMs === undefined ? {} : { limitPauseMs: options.limitPauseMs }),
    });
    this.store = new JobStore(this.db, (id) => this.networks.get(id)?.explorer ?? null);
    this.planner = new Planner({
      store: this.store,
      portfolio: this.portfolio,
      settings: this.settings,
      chain,
      network,
      hasKey,
      isPublicKey: (a) => this.#isPublicKey(a),
    });
    this.engine = new Engine({
      store: this.store,
      vault: this.vault,
      settings: this.settings,
      portfolio: this.portfolio,
      chain,
      network,
      ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
    });
  }

  startBackground(): void {
    this.engine.recover();
    this.engine.startWatcher();
    void this.engine.reconcile().catch((err: unknown) => log.warn(errorMessage(err)));
    void this.probeNetwork();
    const every = (ms: number, fn: () => void): void => {
      this.#timers.push(repeat(fn, ms));
    };
    every(20_000, () => void this.probeNetwork());
    every(2_000, () => this.#autoLockTick());
    every(2_000, () => this.#autoRefreshTick());
  }

  /** Refreshes balances periodically. Never while a batch is running, to leave the RPC quota to it. */
  #autoRefreshTick(): void {
    const seconds = this.settings.get().refresh.autoRefreshSec;
    const { running, finishedAt } = this.portfolio.scanState;
    if (seconds === 0 || running || this.engine.activeJobId) return;
    if (Date.now() - (finishedAt ?? 0) < seconds * 1000 || this.portfolio.walletAddresses().length === 0) return;
    void this.portfolio.scan(this.chainId, { discover: false }).catch((err: unknown) => log.warn(errorMessage(err)));
  }

  async close(): Promise<void> {
    this.#timers.forEach(clearInterval);
    this.#timers = [];
    this.engine.stopWatcher();
    await this.#pauseEngine();
    this.vault.lock();
    for (const c of this.#chains.values()) c.pool.abort();
    await this.portfolio.stop();
    await this.engine.watcherIdle();
    await this.#probing;
    this.db.close();
  }

  // ---------- Network ----------

  get chainId(): ChainId {
    return this.settings.get().activeChainId;
  }

  network(id: ChainId): NetworkDef {
    const n = this.networks.get(id);
    if (!n) throw new AppError('BAD_NETWORK', `Network ${id} is not supported`);
    return n;
  }

  chain(id: ChainId): ChainClient {
    let client = this.#chains.get(id);
    if (!client) {
      const { rpc } = this.settings.get();
      const custom = this.customRpcs(id).urls;
      const defaults = rpc.useDefaultRpcs || custom.length === 0 ? this.network(id).defaultRpcs : [];
      const urls = [
        ...custom.map((url) => ({ url, custom: true })),
        ...defaults.filter((u) => !custom.includes(u)).map((url) => ({ url, custom: false })),
      ];
      client = new ChainClient(
        new RpcPool({ chainId: id, urls, timeoutMs: rpc.timeoutMs, requestsPerSecond: rpc.requestsPerSecond }),
        this.network(id).fees,
      );
      this.#chains.set(id, client);
    }
    return client;
  }

  customRpcs(id: ChainId): { urls: string[]; source: SecretStatus['customRpcSource'] } {
    if (!this.ownNetworks) return { urls: [], source: null };
    const stored = this.vault.getSecret(`rpc:${id}`);
    if (stored) return { urls: JSON.parse(stored) as string[], source: this.vault.encrypted ? 'vault' : 'memory' };
    const env = this.#config.envRpcUrls[id] ?? [];
    const valid = env.flatMap((u) => {
      try {
        return [assertRpcUrl(u)];
      } catch (err) {
        log.warn(`Skipped an RPC URL from .env: ${errorMessage(err)}`);
        return [];
      }
    });
    return { urls: valid, source: valid.length > 0 ? 'env' : null };
  }

  setCustomRpcs(id: ChainId, urls: string[]): void {
    this.#assertIdle('change the RPC');
    this.#assertOwnNetworks();
    const clean = [...new Set(urls.map(assertRpcUrl))];
    this.vault.setSecret(`rpc:${id}`, clean.length > 0 ? JSON.stringify(clean) : null);
    this.resetChains();
  }

  setApiKey(name: IndexerName, value: string | null): void {
    this.vault.setSecret(`indexer:${name}`, value?.trim() || null);
  }

  // ---------- Networks added by the user ----------

  #loadOwnNetworks(): void {
    if (!this.ownNetworks) return;
    for (const n of parseSaved(this.settings.customNetworks())) {
      if (!this.networks.has(n.chainId)) this.networks.set(n.chainId, toDefinition(n));
    }
  }

  #assertOwnNetworks(): void {
    if (!this.ownNetworks) {
      throw new AppError('OWN_NETWORKS_OFF', 'This page may only contact its fixed list of servers. Allow your own networks first', 403);
    }
  }

  /** Reads what an RPC serves, before anything is saved. */
  async detectNetwork(rawUrl: string): Promise<NetworkCandidate & { fees: FeeModel }> {
    this.#assertOwnNetworks();
    const url = assertRpcUrl(rawUrl);
    const { timeoutMs, requestsPerSecond } = this.settings.get().rpc;
    const chainId = await readChainId(url, timeoutMs);
    const offeredAs = this.networks.get(chainId)?.name ?? null;
    const chain = new ChainClient(new RpcPool({ chainId, urls: [{ url, custom: true }], timeoutMs, requestsPerSecond }));
    const [gasPrice, fees] = await Promise.all([chain.gasPrice(), offeredAs ? Promise.resolve<FeeModel>('exact') : detectFeeModel(chain)]);
    return { chainId, known: knownNetwork(chainId), offeredAs, gasPrice: gasPrice.toString(), leavesDust: fees !== 'exact', fees };
  }

  /** Adds a network and selects it. Its chain ID and fees always come from the RPC, never from the user. */
  async addNetwork(rawUrl: string, input: NetworkDetails): Promise<NetworkInfo> {
    this.#assertIdle('add a network');
    const details = checkedDetails(input);
    const url = assertRpcUrl(rawUrl);
    const found = await this.detectNetwork(url);
    this.#assertIdle('add a network');
    if (found.offeredAs) {
      throw new AppError('NETWORK_EXISTS', `This RPC serves ${found.offeredAs}, which is already in the list. To use this RPC there, add it in Settings`, 409);
    }
    const saved = parseSaved(this.settings.customNetworks());
    if (saved.length >= MAX_OWN_NETWORKS) throw new AppError('TOO_MANY', `You can add at most ${MAX_OWN_NETWORKS} networks`);
    const secret = mayHoldKey(url);
    if (secret) this.vault.setSecret(`rpc:${found.chainId}`, JSON.stringify([url]));
    const definition = {
      chainId: found.chainId,
      ...details,
      // A public network with real assets cannot be declared a test network, which would allow publicly known keys.
      isTest: found.known ? found.known.isTest : details.isTest,
      fees: found.fees,
      rpcs: secret ? [] : [url],
      maxGasPriceGwei: priceCeiling(BigInt(found.gasPrice)),
    };
    this.settings.setCustomNetworks(JSON.stringify([...saved.filter((n) => n.chainId !== found.chainId), definition]));
    this.networks.set(found.chainId, toDefinition(definition));
    this.selectNetwork(found.chainId);
    return this.#info(this.network(found.chainId));
  }

  removeNetwork(id: ChainId): void {
    this.#assertIdle('remove a network');
    if (!this.network(id).custom) throw new AppError('BAD_NETWORK', 'Only networks you added can be removed');
    const interrupted = this.store.jobIdsByStatus('interrupted').some((job) => this.store.job(job)?.chainId === id);
    if (interrupted || this.store.unresolvedTxs({ chainId: id }).length > 0) {
      throw new AppError('NETWORK_IN_USE', 'This network still has unfinished transactions. Finish or cancel them first', 409);
    }
    this.vault.setSecret(`rpc:${id}`, null);
    this.settings.setCustomNetworks(JSON.stringify(parseSaved(this.settings.customNetworks()).filter((n) => n.chainId !== id)));
    this.networks.delete(id);
    this.settings.forget(id);
    this.resetChains();
  }

  selectNetwork(id: ChainId): void {
    this.network(id);
    if (id === this.chainId) return;
    this.#assertIdle('change the network');
    this.settings.select(id);
    this.resetChains();
    // Balances belong to one network, so wallets that were never read here are read now.
    const fresh = this.portfolio.neverScanned(id);
    if (fresh.length > 0) this.portfolio.scanNewWallets(id, fresh);
  }

  resetChains(): void {
    this.#chains.clear();
    this.#networkStatus = { connected: false, blockNumber: null, gasPrice: null, checkedAt: null, endpoints: [] };
    void this.probeNetwork();
  }

  probeNetwork(): Promise<void> {
    this.#probing ??= this.#probe()
      .catch((err: unknown) => log.warn(`RPC check failed: ${errorMessage(err)}`))
      .finally(() => {
        this.#probing = null;
      });
    return this.#probing;
  }

  async #probe(): Promise<void> {
    for (;;) {
      const id = this.chainId;
      const chain = this.chain(id);
      const { endpoints, blockNumber } = await chain.pool.probe();
      let gasPrice: bigint | null = null;
      if (blockNumber !== null) gasPrice = await chain.gasPrice().catch(() => null);
      // The network or the RPC list changed during the check: this result is out of date, check again.
      if (id !== this.chainId || chain !== this.chain(id)) continue;
      this.#networkStatus = {
        connected: blockNumber !== null,
        blockNumber: blockNumber?.toString() ?? null,
        gasPrice: gasPrice?.toString() ?? null,
        checkedAt: Date.now(),
        endpoints,
      };
      return;
    }
  }

  // ---------- Settings ----------

  updateSettings(next: unknown): Settings {
    const before = this.settings.get();
    const requested = (next as Partial<Settings> | null)?.activeChainId;
    if (requested !== undefined && !this.networks.has(requested)) {
      throw new AppError('BAD_NETWORK', 'This network is not supported');
    }
    if (this.engine.activeJobId) this.#assertIdle('change settings');
    const after = this.settings.set(next);
    if (
      before.activeChainId !== after.activeChainId ||
      JSON.stringify(before.rpc) !== JSON.stringify(after.rpc)
    ) {
      this.resetChains();
    }
    return after;
  }

  // ---------- Wallets and keys ----------

  importWallets(text: string, dryRun: boolean): ImportResult {
    if (text.split('\n').length > MAX_IMPORT_LINES) {
      throw new AppError('TOO_MANY', `You can import at most ${MAX_IMPORT_LINES} lines at a time`);
    }
    if (this.vault.locked) throw new AppError('VAULT_LOCKED', 'Unlock the vault before importing', 423);
    const parsed = parseKeyList(text, { allowPublicTestKeys: this.network(this.chainId).isTest });
    const result: ImportResult = {
      dryRun,
      added: [],
      reattached: [],
      duplicates: [...parsed.duplicates],
      errors: parsed.errors,
      persisted: this.vault.encrypted,
    };
    const fresh = parsed.keys.filter((k) => {
      const listed = this.portfolio.hasWallet(k.address);
      if (listed && this.vault.has(k.address)) {
        result.duplicates.push(k.address);
        k.key.fill(0);
        return false;
      }
      (listed ? result.reattached : result.added).push(k.address);
      return true;
    });
    if (dryRun) {
      wipeParsed(fresh);
      return result;
    }
    const added = new Set(result.added);
    this.vault.addKeys(fresh.map((k) => ({ address: k.address, key: k.key })));
    this.portfolio.addWallets(fresh.filter((k) => added.has(k.address)).map((k) => ({ address: k.address, label: k.label })));
    return result;
  }

  removeWallets(addresses: Address[]): void {
    this.#assertIdle('delete wallets');
    const master = this.settings.masterAddress();
    this.portfolio.removeWallets(addresses);
    // The Master Gas Wallet still needs its key to fund gas, even if it is no longer in the source wallet list.
    this.vault.removeKeys(addresses.filter((a) => a !== master));
  }

  /** Sets the Master Gas Wallet from a new private key or from a listed wallet whose key is loaded. */
  setMaster(input: { privateKey?: string; address?: string }): Address {
    this.#assertIdle('change the Master Gas Wallet');
    let address: Address;
    if (input.privateKey) {
      const parsed = parseKeyList(input.privateKey, { allowPublicTestKeys: this.network(this.chainId).isTest });
      const [only] = parsed.keys;
      if (!only || parsed.keys.length !== 1 || parsed.errors.length > 0) {
        wipeParsed(parsed.keys);
        throw new AppError('BAD_KEY', parsed.errors[0]?.message ?? 'Enter exactly one private key');
      }
      address = only.address;
      this.vault.addKeys([{ address, key: only.key }]);
    } else {
      address = getAddress(input.address ?? '');
      if (!this.vault.has(address)) throw new AppError('KEY_MISSING', 'This wallet has no private key in memory', 423);
    }
    if (!this.network(this.chainId).isTest && this.#isPublicKey(address)) throw new AppError('PUBLIC_KEY', PUBLIC_MASTER_REASON);
    this.#dropMasterKeyIfUnlisted(address);
    this.settings.setMasterAddress(address);
    return address;
  }

  #isPublicKey(address: Address): boolean {
    return isPublicTestAddress(address) || (this.vault.has(address) && this.vault.withKey(address, isWeakKey));
  }

  clearMaster(): void {
    this.#assertIdle('remove the Master Gas Wallet');
    this.#dropMasterKeyIfUnlisted(null);
    this.settings.setMasterAddress(null);
  }

  #dropMasterKeyIfUnlisted(next: Address | null): void {
    const previous = this.settings.masterAddress();
    if (previous && previous !== next && !this.portfolio.hasWallet(previous)) this.vault.removeKeys([previous]);
  }

  /** Locks the wallets: stops the running batch at a safe point, then removes the keys from RAM. */
  async lock(force: boolean): Promise<void> {
    if (this.engine.activeJobId && !force) {
      throw new AppError('JOB_RUNNING', 'A batch is running. Locking the wallets will pause it.', 409);
    }
    const cut = await this.#pauseEngine();
    this.vault.lock();
    // The user's own RPC URLs are in the encrypted vault, so fall back to the public RPCs.
    if (cut || this.vault.encrypted) this.resetChains();
  }

  /** Waits up to 3 seconds for the engine to stop, then cuts the network. Returns true if it had to be cut. */
  async #pauseEngine(): Promise<boolean> {
    const paused = this.engine.pause().then(() => true);
    if (await Promise.race([paused, sleep(3000).then(() => false)])) return false;
    for (const c of this.#chains.values()) c.pool.abort();
    await paused;
    return true;
  }

  async unlock(password: string): Promise<number> {
    const count = await this.vault.unlock(password);
    this.touch();
    this.resetChains();
    return count;
  }

  touch(): void {
    this.#lastActivity = Date.now();
  }

  autoLockAt(): number {
    return this.#lastActivity + this.settings.get().security.autoLockMinutes * 60_000;
  }

  #autoLockTick(): void {
    // Never lock in the middle of a batch: funded coins would be stuck in the source wallets. Count again after it ends.
    if (this.engine.activeJobId) {
      this.touch();
      return;
    }
    // An open vault keeps its decryption key and the API keys in RAM even when there are no wallets yet.
    const open = this.vault.encrypted && !this.vault.locked;
    if ((this.vault.size === 0 && !open) || Date.now() < this.autoLockAt()) return;
    log.info('Wallets locked automatically after inactivity');
    void this.lock(false).catch((err: unknown) => log.warn(errorMessage(err)));
  }

  #assertIdle(action: string): void {
    if (this.engine.activeJobId) {
      throw new AppError('JOB_RUNNING', `You cannot ${action} while a batch is running`, 409);
    }
  }

  // ---------- State ----------

  #apiKey(name: IndexerName): string | null {
    return this.vault.getSecret(`indexer:${name}`) ?? this.#config.envApiKeys[name];
  }

  secretStatus(): SecretStatus {
    const own = this.vault.encrypted ? 'vault' : 'memory';
    const rpc = this.customRpcs(this.chainId);
    return {
      indexers: Object.fromEntries(
        INDEXER_NAMES.map((n) => {
          const source = this.vault.getSecret(`indexer:${n}`) ? own : this.#config.envApiKeys[n] ? 'env' : null;
          return [n, { configured: source !== null, source }];
        }),
      ) as SecretStatus['indexers'],
      customRpcCount: rpc.urls.length,
      customRpcSource: rpc.source,
    };
  }

  #info(n: NetworkDef): NetworkInfo {
    const { list, open, binance } = n.sources;
    return {
      chainId: n.chainId,
      name: n.name,
      nativeSymbol: n.nativeSymbol,
      explorer: n.explorer,
      isTest: n.isTest,
      custom: n.custom,
      tokenList: list?.title ?? null,
      openSources: [...(open ? [open.title] : []), ...(binance && this.#askBinance ? ['Binance Web3'] : [])],
      indexers: INDEXERS.filter((ix) => ix.supports(n)).map((ix) => ix.name),
      leavesDust: n.fees !== 'exact',
    };
  }

  state(): AppState {
    const id = this.chainId;
    const network = this.network(id);
    const master = this.settings.masterAddress();
    const portfolio = this.portfolio.portfolio(id);
    const held = portfolio.tokens.filter((t) => !t.hidden && t.holders.length > 0);
    const priced = held.filter((t) => t.totalUsdMicros !== null);
    const masterBalance = master ? this.portfolio.cachedBalance(id, master) : null;
    const txs = this.store.countTxs(id);
    const bnb = BigInt(portfolio.nativeTotal);
    return {
      version: APP_VERSION,
      ownNetworks: this.ownNetworks,
      networks: [...this.networks.values()].map((n) => this.#info(n)),
      network: this.#info(network),
      networkStatus: this.#networkStatus,
      vault: this.vault.status(this.engine.activeJobId ? null : this.autoLockAt()),
      settings: this.settings.get(),
      secrets: this.secretStatus(),
      master: master
        ? {
            address: master,
            hasKey: this.vault.has(master),
            bnb: masterBalance?.amount ?? null,
            updatedAt: masterBalance?.updatedAt ?? null,
          }
        : null,
      scan: this.portfolio.scanState,
      activeJobId: this.engine.activeJobId,
      // A batch on a network that is no longer offered cannot be resumed, so it is not announced.
      interruptedJobIds: this.store.jobIdsByStatus('interrupted').filter((job) => {
        const chainId = this.store.job(job)?.chainId;
        return chainId !== undefined && this.networks.has(chainId);
      }),
      dashboard: {
        walletCount: this.portfolio.walletAddresses().length,
        totalBnb: bnb.toString(),
        bnbPriceUsd: portfolio.nativePriceUsd,
        bnbUsdMicros: portfolio.nativePriceUsd ? usdMicros(bnb, 18, portfolio.nativePriceUsd).toString() : null,
        tokenUsdMicros:
          priced.length > 0 ? priced.reduce((s, t) => s + BigInt(t.totalUsdMicros ?? '0'), 0n).toString() : null,
        tokenTypes: held.length,
        pendingTxs: txs.pending,
        failedTxs: txs.failed,
      },
    };
  }
}
