import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Address, Job, JobItem, Settings, TransferMode } from '../../shared/types.ts';
import type { Config } from '../../server/config.ts';
import { DEFAULT_SETTINGS } from '../../server/core/settings.ts';
import { addressFromKey } from '../../server/core/signer.ts';
import { Services } from '../../server/services.ts';
import type { ServiceOptions } from '../../server/services.ts';
import { BNB } from './testchain.ts';
import type { TestChain } from './testchain.ts';

export interface TestWallet {
  hex: string;
  address: Address;
}

export const newWallet = (): TestWallet => {
  const key = randomBytes(32);
  return { hex: `0x${key.toString('hex')}`, address: addressFromKey(key) };
};
export const newWallets = (n: number): TestWallet[] => Array.from({ length: n }, newWallet);

export const testConfig = (rpcUrl: string, over: Partial<Config> = {}): Config => ({
  port: 0,
  dataDir: '',
  webDir: '',
  localRpcUrl: rpcUrl,
  envRpcUrls: { 56: [], 97: [] },
  envApiKeys: { moralis: null, ankr: null, nodereal: null, binplorer: null },
  ...over,
});

/** Where the database files are. The test run for the web version replaces it with a model of the browser's file system. */
export const testDisk = {
  copy(from: string, to: string): void {
    for (const f of ['app.db', 'app.db-wal']) if (existsSync(join(from, f))) cpSync(join(from, f), join(to, f));
  },
  /** Called before a copied folder is opened. */
  mount: (_dir: string): Promise<void> => Promise.resolve(),
};

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export class Rig {
  readonly chain: TestChain;
  readonly dir: string;
  services: Services;
  readonly master: TestWallet = newWallet();
  readonly #rpcUrl: string;

  constructor(chain: TestChain, rpcUrl = chain.url, options: ServiceOptions = {}) {
    this.chain = chain;
    this.#rpcUrl = rpcUrl;
    this.dir = mkdtempSync(join(tmpdir(), 'bmw-test-'));
    this.services = new Services(testConfig(rpcUrl), { dbPath: join(this.dir, 'app.db'), pollMs: 40, ...options });
    this.configure({});
  }

  configure(over: DeepPartial<Settings>): void {
    const base = { ...DEFAULT_SETTINGS, activeChainId: 31337 as const };
    this.services.updateSettings({
      ...base,
      // Factor 100%: on the test chain the gas price is derived from our own transactions, so it would keep climbing.
      gas: { ...base.gas, priceMultiplierPct: 100, ...over.gas },
      batch: { ...base.batch, confirmations: 1, receiptTimeoutSec: 15, ...over.batch },
      rpc: { ...base.rpc, requestsPerSecond: 200, timeoutMs: 2000, ...over.rpc },
      discovery: { ...base.discovery, ...over.discovery },
      security: { ...base.security, ...over.security },
      refresh: { ...base.refresh, ...over.refresh },
    });
  }

  importWallets(wallets: TestWallet[]): void {
    const r = this.services.importWallets(wallets.map((w) => w.hex).join('\n'), false);
    if (r.errors.length > 0) throw new Error(JSON.stringify(r.errors));
  }

  async setupMaster(bnb = 1n * BNB): Promise<void> {
    await this.chain.setBalance(this.master.address, bnb);
    this.services.setMaster({ privateKey: this.master.hex });
  }

  async plan(
    token: Address,
    sources: TestWallet[],
    destination: Address,
    over: Partial<{
      mode: TransferMode;
      fixedAmount: bigint;
      minBalance: bigint;
      autoFund: boolean;
      autoSweep: boolean;
      concurrency: number;
    }> = {},
  ): Promise<Job> {
    const id = await this.services.planner.planTransfer(31337, {
      token,
      sources: sources.map((s) => s.address),
      destination,
      mode: 'max',
      fixedAmount: null,
      minBalance: null,
      autoFund: true,
      autoSweep: true,
      concurrency: 3,
      ...over,
    });
    return this.job(id);
  }

  /** Transfers BNB itself. */
  async planNative(
    sources: TestWallet[],
    destination: Address,
    over: Partial<{ mode: TransferMode; fixedAmount: bigint; minBalance: bigint; concurrency: number }> = {},
  ): Promise<Job> {
    const id = await this.services.planner.planNativeTransfer(31337, {
      sources: sources.map((s) => s.address),
      destination,
      mode: 'max',
      fixedAmount: null,
      minBalance: null,
      concurrency: 3,
      ...over,
    });
    return this.job(id);
  }

  async execute(id: string): Promise<Job> {
    this.services.engine.start(id);
    await this.services.engine.idle();
    return this.job(id);
  }

  job(id: string): Job {
    const job = this.services.store.fullJob(id, new Map());
    if (!job) throw new Error('Job not found');
    return job;
  }

  item(id: string, wallet: TestWallet): JobItem {
    const item = this.job(id).items.find((i) => i.wallet === wallet.address);
    if (!item) throw new Error('Item not found');
    return item;
  }

  /** Copies the database files exactly as they are on disk now, like a sudden power cut. */
  snapshotDisk(): string {
    const dir = mkdtempSync(join(tmpdir(), 'bmw-crash-'));
    testDisk.copy(this.dir, dir);
    return dir;
  }

  /** Opens a new app from a disk snapshot. RAM is empty: keys have to be imported again. */
  async rebootFrom(dir: string, rpcUrl = this.#rpcUrl): Promise<void> {
    await testDisk.mount(dir);
    this.services = new Services(testConfig(rpcUrl), { dbPath: join(dir, 'app.db'), pollMs: 40 });
    this.services.engine.recover();
  }

  /** Closes the app normally and opens it again on the same files. */
  async restart(options: ServiceOptions = {}): Promise<void> {
    await this.services.close();
    this.services = new Services(testConfig(this.#rpcUrl), { dbPath: join(this.dir, 'app.db'), pollMs: 40, ...options });
  }

  async dispose(): Promise<void> {
    await this.services.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

export async function until(check: () => boolean | Promise<boolean>, what: string, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for: ${what}`);
}
