import { z } from 'zod';
import type { Address, ChainId, Settings } from '../../shared/types.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import type { GasPricePolicy } from './gas.ts';
import { parseBnb, parseGwei } from './units.ts';

const decimal = z.string().trim().regex(/^\d{1,9}(\.\d{1,18})?$/, 'Must be a decimal number that is not negative');
const gwei = z.string().trim().regex(/^\d{1,6}(\.\d{1,9})?$/, 'Gwei allows at most 9 decimal places');

export const settingsSchema = z.object({
  activeChainId: z.union([z.literal(56), z.literal(97), z.literal(31337)]),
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

export class SettingsStore {
  readonly #db: Db;
  #current: Settings;

  constructor(db: Db, availableChains: ReadonlySet<ChainId>) {
    this.#db = db;
    this.#current = this.#load();
    if (!availableChains.has(this.#current.activeChainId)) {
      const [first = 56] = availableChains;
      this.#current = { ...this.#current, activeChainId: first };
    }
  }

  get(): Settings {
    return this.#current;
  }

  set(next: unknown): Settings {
    const parsed = settingsSchema.safeParse(next);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new AppError('BAD_SETTINGS', `Invalid setting (${issue?.path.join('.')}): ${issue?.message}`);
    }
    const s = parsed.data;
    if (parseGwei(s.gas.minGasPriceGwei) === 0n) {
      throw new AppError('BAD_SETTINGS', 'The minimum gas price must be greater than 0');
    }
    if (parseGwei(s.gas.minGasPriceGwei) > parseGwei(s.gas.maxGasPriceGwei)) {
      throw new AppError('BAD_SETTINGS', 'The minimum gas price is higher than the maximum gas price');
    }
    this.#write('app', JSON.stringify(s));
    this.#current = s;
    return s;
  }

  masterAddress(): Address | null {
    return (this.#read('master') as Address | null) ?? null;
  }

  setMasterAddress(address: Address | null): void {
    if (address) this.#write('master', address);
    else this.#db.prepare("DELETE FROM settings WHERE key = 'master'").run();
  }

  gasPolicy(): GasPricePolicy {
    const g = this.#current.gas;
    return {
      multiplierPct: g.priceMultiplierPct,
      minWei: parseGwei(g.minGasPriceGwei),
      maxWei: parseGwei(g.maxGasPriceGwei),
    };
  }

  masterReserve(): bigint {
    return parseBnb(this.#current.gas.masterReserveBnb);
  }

  #load(): Settings {
    const raw = this.#read('app');
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = settingsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : structuredClone(DEFAULT_SETTINGS);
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
