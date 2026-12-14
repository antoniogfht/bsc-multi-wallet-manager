import { getLang, tr } from './i18n.ts';

/** Formatting for DISPLAY. The source data is always an integer string from the server. */

const group = (whole: string): string => whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Every decimal digit, no rounding. */
export function exactUnits(value: string | bigint, decimals: number): string {
  const v = BigInt(value);
  const digits = (v < 0n ? -v : v).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const frac = decimals > 0 ? digits.slice(-decimals).replace(/0+$/, '') : '';
  return `${v < 0n ? '-' : ''}${group(whole)}${frac ? `.${frac}` : ''}`;
}

/**
 * Shortens the fraction for reading, but CUTS instead of rounding up, and never shows a non-zero
 * balance as "0".
 */
export function shortUnits(value: string | bigint, decimals: number, digits = 6): string {
  const exact = exactUnits(value, decimals);
  const [whole = '0', frac = ''] = exact.split('.');
  const isZeroWhole = whole === '0' || whole === '-0';
  let shown = frac.slice(0, isZeroWhole ? Math.max(digits, frac.search(/[1-9]/) + 4) : digits);
  if (isZeroWhole && shown.length > 14) shown = shown.slice(0, 14);
  shown = shown.replace(/0+$/, '');
  if (!shown && frac && isZeroWhole) return '<0.00000000000001';
  return `${whole}${shown ? `.${shown}` : ''}`;
}

export const bnb = (wei: string | bigint, digits = 6): string => shortUnits(wei, 18, digits);

export function usd(micros: string | null): string {
  if (micros === null) return '—';
  const v = BigInt(micros);
  if (v > 0n && v < 10_000n) return '<$0.01';
  const cents = (v / 10_000n).toString().padStart(3, '0');
  return `$${group(cents.slice(0, -2))}.${cents.slice(-2)}`;
}

export const gwei = (wei: string): string => shortUnits(wei, 9, 4);
export const shortAddress = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;

const dateTime = {
  vi: new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'medium' }),
  en: new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium' }),
};
export const when = (ms: number | null): string => (ms === null ? '—' : dateTime[getLang()].format(ms));

export function ago(ms: number | null): string {
  if (ms === null) return tr('not updated yet');
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 10) return tr('just now');
  if (s < 60) return tr('{0} {0|second|seconds} ago', s);
  if (s < 3600) return tr('{0} {0|minute|minutes} ago', Math.floor(s / 60));
  if (s < 86_400) return tr('{0} {0|hour|hours} ago', Math.floor(s / 3600));
  return when(ms);
}

/** Compares two large integer strings for sorting. null always comes last. */
export function compareBig(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  const d = BigInt(a) - BigInt(b);
  return d > 0n ? 1 : d < 0n ? -1 : 0;
}
