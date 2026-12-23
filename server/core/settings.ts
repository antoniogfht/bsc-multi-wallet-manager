import { z } from 'zod';
import type { Address, ChainId, Settings } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import type { GasPricePolicy } from './gas.ts';
import type { NetworkDef } from './networks.ts';
import { parseBnb, parseGwei } from './units.ts';

const decimal = z.string().trim().regex(/^\d{1,9}(\.\d{1,18})?$/, 'Must be a decimal number that is not negative');
const gwei = z.string().trim().regex(/^\d{1,6}(\.\d{1,9})?$/, 'Gwei allows at most 9 decimal places');

/** Saved once per network: prices and block times differ by a factor of thousands. */
const networkSchema = z.object({
  gas: z.object({
    priceMultiplierPct: z.number().min(100).max(500),
    minGasPriceGwei: gwei,
    maxGasPriceGwei: gwei,
    limitBufferPct: z.number().min(0).max(200),
    safetyBufferPct: z.number().min(0).max(300),
    masterReserveBnb: decimal,
    autoFund: z.boolean(),
    autoSweep: z.boolean(),
    sweepOnFailure: z.boolean(),
  }),
  batch: z.object({
    concurrency: z.number().int().min(1).max(20),
    confirmations: z.number().int().min(1).max(50),
    receiptTimeoutSec: z.number().int().min(15).max(900),
  }),
});

const globalSchema = z.object({
  activeChainId: z.number().int().positive(),
  rpc: z.object({
    requestsPerSecond: z.number().min(1).max(200),
    timeoutMs: z.number().int().min(1000).max(60_000),
    useDefaultRpcs: z.boolean(),
  }),
  discovery: z.object({ usePancakeList: z.boolean(), useIndexers: z.boolean() }),
  refresh: z.object({
    autoRefreshSec: z.number().int().min(0).max(3600),
  }),
  security: z.object({ autoLockMinutes: z.number().int().min(1).max(240) }),
});

export const settingsSchema = globalSchema.extend(networkSchema.shape);
type NetworkSettings = Pick<Settings, 'gas' | 'batch'>;
type GlobalSettings = Omit<Settings, 'gas' | 'batch'>;

/** The gas and batch values here are those of BNB Smart Chain; other networks replace them, see networks.ts. */
export const DEFAULT_SETTINGS: Settings = {
  activeChainId: 56,
  gas: {
    priceMultiplierPct: 110,
    minGasPriceGwei: '0.05',
    maxGasPriceGwei: '5',
    limitBufferPct: 20,
    safetyBufferPct: 15,
    masterReserveBnb: '0.001',
    autoFund: true,
    autoSweep: true,
    sweepOnFailure: false,
  },
  batch: { concurrency: 3, confirmations: 3, receiptTimeoutSec: 90 },
  rpc: { requestsPerSecond: 15, timeoutMs: 12_000, useDefaultRpcs: true },
  discovery: { usePancakeList: true, useIndexers: true },
  refresh: { autoRefreshSec: 0 },
  security: { autoLockMinutes: 15 },
};

function parsedOr<T>(schema: z.ZodType<T>, raw: string | null, fallback: T): T {
  if (!raw) return structuredClone(fallback);
  const parsed = schema.safeParse(JSON.parse(raw));
  return parsed.success ? parsed.data : structuredClone(fallback);
}

export class SettingsStore {
  readonly #db: Db;
  readonly #networks: ReadonlyMap<ChainId, NetworkDef>;
  #global: GlobalSettings;
  readonly #perNetwork = new Map<ChainId, NetworkSettings>();

  constructor(db: Db, networks: ReadonlyMap<ChainId, NetworkDef>) {
    this.#db = db;
    this.#networks = networks;
    this.#global = parsedOr(globalSchema, this.#read('app'), globalSchema.parse(DEFAULT_SETTINGS));
  }

  /** The selected network. A saved choice that is not offered right now is kept, but not used. */
  get activeChainId(): ChainId {
    const { activeChainId } = this.#global;
    if (this.#networks.has(activeChainId) || this.#networks.has(56)) return this.#networks.has(activeChainId) ? activeChainId : 56;
    return [...this.#networks.keys()][0] ?? 56;
  }

  /** The settings for one network. Default: the selected one. */
  get(chainId: ChainId = this.activeChainId): Settings {
    return { ...this.#global, ...this.#network(chainId), activeChainId: this.activeChainId };
  }

  #network(chainId: ChainId): NetworkSettings {
    let own = this.#perNetwork.get(chainId);
    if (!own) {
      const { gas, batch } = DEFAULT_SETTINGS;
      const d = this.#networks.get(chainId)?.defaults;
      own = parsedOr(networkSchema, this.#read(`network:${chainId}`), { gas: { ...gas, ...d?.gas }, batch: { ...batch, ...d?.batch } });
      this.#perNetwork.set(chainId, own);
    }
    return own;
  }

  /** The gas and batch values belong to `activeChainId` of the same object, which becomes the selected network. */
  set(next: unknown): Settings {
    const parsed = settingsSchema.safeParse(next);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new AppError('BAD_SETTINGS', `Invalid setting (${issue?.path.join('.')}): ${issue?.message}`);
    }
    const { gas, batch, ...global } = parsed.data;
    if (parseGwei(gas.minGasPriceGwei) === 0n) {
      throw new AppError('BAD_SETTINGS', 'The minimum gas price must be greater than 0');
    }
    if (parseGwei(gas.minGasPriceGwei) > parseGwei(gas.maxGasPriceGwei)) {
      throw new AppError('BAD_SETTINGS', 'The minimum gas price is higher than the maximum gas price');
    }
    this.#write(`network:${global.activeChainId}`, JSON.stringify({ gas, batch }));
    this.#perNetwork.set(global.activeChainId, { gas, batch });
    this.#setGlobal(global);
    return this.get();
  }

  /** Selects a network and keeps the settings of every network as they are. */
  select(chainId: ChainId): void {
    this.#setGlobal({ ...this.#global, activeChainId: chainId });
  }

  /** Forgets the settings of a network that is being removed. */
  forget(chainId: ChainId): void {
    this.#db.prepare('DELETE FROM settings WHERE key = ?').run(`network:${chainId}`);
    this.#perNetwork.delete(chainId);
    if (this.#global.activeChainId === chainId) this.select(this.activeChainId);
  }

  #setGlobal(global: GlobalSettings): void {
    this.#write('app', JSON.stringify(global));
    this.#global = global;
  }

  /** Networks added by the user, as saved. */
  customNetworks(): string | null {
    return this.#read('networks');
  }

  setCustomNetworks(json: string): void {
    this.#write('networks', json);
  }

  masterAddress(): Address | null {
    return (this.#read('master') as Address | null) ?? null;
  }

  setMasterAddress(address: Address | null): void {
    if (address) this.#write('master', address);
    else this.#db.prepare("DELETE FROM settings WHERE key = 'master'").run();
  }

  gasPolicy(chainId: ChainId): GasPricePolicy {
    const { gas } = this.#network(chainId);
    return {
      multiplierPct: gas.priceMultiplierPct,
      minWei: parseGwei(gas.minGasPriceGwei),
      maxWei: parseGwei(gas.maxGasPriceGwei),
    };
  }

  masterReserve(chainId: ChainId): bigint {
    return parseBnb(this.#network(chainId).gas.masterReserveBnb);
  }

  #read(key: string): string | null {
    const row = this.#db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  #write(key: string, value: string): void {
    this.#db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value);
  }
}
