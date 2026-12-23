/** All gas arithmetic, pure functions on BigInt (wei) only, so they can be unit tested on their own. */

import { AppError } from './errors.ts';
import { formatUnits, maxBig } from './units.ts';

export const NATIVE_TRANSFER_GAS = 21_000n;

/**
 * Gas ceiling for one transaction. A token transfer usually costs 30,000 to a few hundred thousand gas;
 * a token asking for more only wants to burn the sender's coins (and those of the Master Gas Wallet).
 */
export const MAX_TX_GAS = 3_000_000n;
/** Networks that count layer 1 data as gas can honestly ask for more. */
export const MAX_TX_GAS_ESTIMATED = 10_000_000n;

/** value × (100 + pct)%, rounded UP so the fee is never short. */
export function addPercent(value: bigint, pct: number): bigint {
  const bps = BigInt(Math.round(pct * 100));
  return (value * (10_000n + bps) + 9_999n) / 10_000n;
}

/** Gas limit from the node's estimate plus the buffer. Refuses abnormal estimates instead of paying for them. */
export function gasLimitFor(estimate: bigint, bufferPct: number, max = MAX_TX_GAS): bigint {
  if (estimate > max) {
    throw new AppError(
      'GAS_LIMIT_TOO_HIGH',
      `This transaction asks for ${estimate} gas, above the safety limit of ${max}. The contract may be designed to burn your coins`,
    );
  }
  return addPercent(estimate, bufferPct);
}

export function scalePercent(value: bigint, pct: number): bigint {
  const bps = BigInt(Math.round(pct * 100));
  return (value * bps + 9_999n) / 10_000n;
}

export interface GasPricePolicy {
  multiplierPct: number;
  minWei: bigint;
  maxWei: bigint;
}

export interface GasPriceRange {
  /** The lowest price the network accepts right now. */
  floor: bigint;
  /** The price to use: the floor plus the priority factor, never above the ceiling. */
  price: bigint;
}

/**
 * Never clamps silently to the ceiling: if the network price is above it, stop and let the user decide,
 * because a transaction below the network price would get stuck.
 */
export function gasPriceRange(networkPrice: bigint, policy: GasPricePolicy): GasPriceRange {
  const floor = maxBig(networkPrice, policy.minWei);
  if (floor > policy.maxWei) {
    throw new AppError(
      'GAS_PRICE_TOO_HIGH',
      `The network gas price (${formatUnits(floor, 9)} gwei) is above your limit (${formatUnits(policy.maxWei, 9)} gwei)`,
    );
  }
  const wanted = maxBig(scalePercent(networkPrice, policy.multiplierPct), floor);
  return { floor, price: wanted > policy.maxWei ? policy.maxWei : wanted };
}

export const resolveGasPrice = (networkPrice: bigint, policy: GasPricePolicy): bigint =>
  gasPriceRange(networkPrice, policy).price;

/**
 * Highest gas price the wallet can pay within [floor, price]. null = not enough even at the floor.
 * Thanks to this, a small price rise after funding does not force a second funding.
 * `extraFee` is what the network takes beyond gas × gas price, see fees.ts.
 */
export function affordableGasPrice(balance: bigint, gasLimit: bigint, range: GasPriceRange, extraFee = 0n): bigint | null {
  const max = (balance - extraFee) / gasLimit;
  if (max < range.floor) return null;
  return max < range.price ? max : range.price;
}

export interface RequiredBnbInput {
  transferGasLimit: bigint;
  /** 0n when the sweep is off. */
  sweepGasLimit: bigint;
  gasPrice: bigint;
  safetyBufferPct: number;
  /** Extra fees of the network for both transactions. */
  extraFee?: bigint;
}

/** Required coins = (transfer gas + sweep gas) × gas price + extra fees + buffer. */
export function requiredBnb(i: RequiredBnbInput): bigint {
  return addPercent((i.transferGasLimit + i.sweepGasLimit) * i.gasPrice + (i.extraFee ?? 0n), i.safetyBufferPct);
}

/** Funding = max(0, Required − Current). */
export function fundingAmount(required: bigint, current: bigint): bigint {
  return required > current ? required - current : 0n;
}

export interface SweepPlan {
  value: bigint;
  fee: bigint;
  /** Amount that cannot be moved if this transaction is impossible. */
  dust: bigint;
}

/**
 * For a legacy transaction to a normal wallet (EOA), gasUsed is always exactly 21,000 and the price paid
 * is exactly gasPrice, so value = balance − fee brings the balance to exactly 0. Where the network adds a fee
 * that can only be predicted, the unused part of that prediction stays in the wallet.
 */
export function planSweep(balance: bigint, gasLimit: bigint, gasPrice: bigint, extraFee = 0n): SweepPlan {
  const fee = gasLimit * gasPrice + extraFee;
  const value = balance > fee ? balance - fee : 0n;
  return { value, fee, dust: value > 0n ? 0n : balance };
}

export interface NativePlan {
  value: bigint;
  fee: bigint;
  gasPrice: bigint;
}

/**
 * Coin transfer whose fee is paid by the sender itself. `fixed` = null means everything: the value is the
 * balance minus the fee, so the wallet ends at exactly 0. Returns null when the fee cannot be paid, even at
 * the floor price.
 */
export function planNative(
  balance: bigint,
  fixed: bigint | null,
  gasLimit: bigint,
  range: GasPriceRange,
  extraFee = 0n,
): NativePlan | null {
  // The most that may go to fees: leave the fixed amount, or at least 1 wei so there is something to send.
  const forFee = balance - (fixed ?? 1n);
  const gasPrice = forFee > 0n ? affordableGasPrice(forFee, gasLimit, range, extraFee) : null;
  if (gasPrice === null) return null;
  const fee = gasLimit * gasPrice + extraFee;
  return { value: fixed ?? balance - fee, fee, gasPrice };
}

export interface FundingCandidate {
  id: number;
  funding: bigint;
  /** Fee of the funding transaction, paid by the Master Gas Wallet. */
  fee: bigint;
}

export interface FundingAllocation {
  funded: number[];
  short: number[];
  totalFunding: bigint;
  totalFundFee: bigint;
}

/**
 * Shares the budget of the Master Gas Wallet in list order. Wallets that need no funding are always eligible.
 * Each funding costs one more fee, paid by the Master Gas Wallet.
 */
export function allocateFunding(
  candidates: FundingCandidate[],
  masterBalance: bigint,
  reserve: bigint,
): FundingAllocation {
  let budget = masterBalance > reserve ? masterBalance - reserve : 0n;
  const out: FundingAllocation = { funded: [], short: [], totalFunding: 0n, totalFundFee: 0n };
  for (const c of candidates) {
    if (c.funding === 0n) {
      out.funded.push(c.id);
      continue;
    }
    const cost = c.funding + c.fee;
    if (cost <= budget) {
      budget -= cost;
      out.funded.push(c.id);
      out.totalFunding += c.funding;
      out.totalFundFee += c.fee;
    } else {
      out.short.push(c.id);
    }
  }
  return out;
}
