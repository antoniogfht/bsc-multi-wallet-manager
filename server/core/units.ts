/** Exact decimal arithmetic with BigInt. Money never uses floating point. */

import { AppError } from './errors.ts';

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/;

/**
 * Converts a decimal string to the smallest unit. Refuses (does not round) more decimals than the token
 * supports, unless the extra digits are all 0.
 */
export function parseUnits(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  const m = DECIMAL_RE.exec(trimmed);
  // Do not repeat the content: the user may have pasted a private key into the amount field by mistake.
  if (!m) throw new AppError('BAD_AMOUNT', 'Invalid amount. Enter a positive number and use a dot for decimals');
  const whole = m[1] ?? '0';
  let frac = m[2] ?? '';
  if (frac.length > decimals) {
    if (/[^0]/.test(frac.slice(decimals))) {
      throw new AppError('BAD_AMOUNT', `This token supports at most ${decimals} decimal places`);
    }
    frac = frac.slice(0, decimals);
  }
  return BigInt(whole + frac.padEnd(decimals, '0'));
}

/** Converts the smallest unit to a full decimal string, without rounding. */
export function formatUnits(value: bigint, decimals: number): string {
  const neg = value < 0n;
  const digits = (neg ? -value : value).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const frac = decimals > 0 ? digits.slice(digits.length - decimals).replace(/0+$/, '') : '';
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`;
}

export const parseBnb = (v: string): bigint => parseUnits(v, 18);
export const formatBnb = (v: bigint): string => formatUnits(v, 18);
export const parseGwei = (v: string): bigint => parseUnits(v, 9);

const PRICE_DECIMALS = 24;
const USD_DECIMALS = 6;

/** API prices are JSON numbers and may look like 1.2e-9. Normalises them to a plain decimal string. */
export function priceToDecimalString(price: number | string): string | null {
  const s = typeof price === 'number' ? String(price) : price.trim();
  const m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m) return null;
  const intPart = m[1] ?? '0';
  const fracPart = m[2] ?? '';
  const exp = Number(m[3] ?? '0');
  if (!Number.isInteger(exp) || Math.abs(exp) > 60) return null;
  let digits = intPart + fracPart;
  let point = intPart.length + exp;
  if (point <= 0) {
    digits = '0'.repeat(1 - point) + digits;
    point = 1;
  }
  if (point > digits.length) digits = digits.padEnd(point, '0');
  const whole = digits.slice(0, point).replace(/^0+(?=\d)/, '');
  const frac = digits.slice(point, point + PRICE_DECIMALS).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

/** USD value in millionths (micro-USD), rounded down. For display only. */
export function usdMicros(amount: bigint, decimals: number, priceUsd: string): bigint {
  const price = parseUnits(priceUsd, PRICE_DECIMALS);
  return (amount * price * 10n ** BigInt(USD_DECIMALS)) / 10n ** BigInt(decimals + PRICE_DECIMALS);
}

export const maxBig = (a: bigint, b: bigint): bigint => (a > b ? a : b);
export const minBig = (a: bigint, b: bigint): bigint => (a < b ? a : b);
