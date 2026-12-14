/**
 * Translation into Vietnamese. English is the original text inside the code; Vietnamese lives in
 * the dictionaries. This file does not depend on a browser, so the server (file export) and the
 * tests can use it too.
 */

import { SERVER_VI } from './messages.vi.ts';

export type Lang = 'en' | 'vi';

export const SLOT = /\{(\d+)(?:\|([^|{}]*)\|([^|{}]*))?\}/g;

/** Fills in the arguments. `{0}` is a value, `{0|wallet|wallets}` picks the singular or plural form. */
export function fill(template: string, args: readonly (string | number)[]): string {
  return template.replace(SLOT, (_, index: string, one?: string, many?: string) => {
    const value = args[Number(index)] ?? '';
    return one === undefined ? String(value) : String(Number(value) === 1 ? one : many);
  });
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Sentences with arguments, such as "{0} failed for {1}/{2} wallets: {3}". The most specific one is tried first. */
const PATTERNS = Object.entries(SERVER_VI)
  .filter(([en]) => en.includes('{0}'))
  .map(([en, vi]) => ({
    re: new RegExp(`^${en.split(/\{\d+\}/).map(escapeRe).join('([\\s\\S]*?)')}$`),
    vi,
    fixed: en.replace(/\{\d+\}/g, '').length,
  }))
  .sort((a, b) => b.fixed - a.fixed);

/** Parts hidden by the log filter (URLs, long hex data). They can appear inside any error message. */
const MASKS: [en: string, vi: string][] = [
  ['[long-data-hidden]', '[dữ-liệu-dài-đã-ẩn]'],
  ['[url-hidden]', '[url-đã-ẩn]'],
  ['[hidden]', '[đã-ẩn]'],
];

function lookup(text: string): string | null {
  const exact = Object.hasOwn(SERVER_VI, text) ? SERVER_VI[text] : undefined;
  if (exact !== undefined) return exact;
  for (const { re, vi } of PATTERNS) {
    const m = re.exec(text);
    // An argument can be a sentence of its own, for example the original error after a colon.
    if (m) return fill(vi, m.slice(1).map(translate));
  }
  // "source: error", for example the error of one RPC.
  const colon = text.indexOf(': ');
  if (colon < 0) return null;
  const [head, tail] = [text.slice(0, colon), text.slice(colon + 2)];
  const [source, message] = [lookup(head), lookup(tail)];
  return source === null && message === null ? null : `${source ?? head}: ${message ?? tail}`;
}

function translate(text: string): string {
  return lookup(text) ?? text;
}

/**
 * Vietnamese version of a sentence produced by the server. Text that is not in the dictionary
 * (original node errors, token names, wallet labels) is returned unchanged.
 */
export function vietnameseOf(text: string): string {
  return MASKS.reduce((s, [en, vi]) => s.replaceAll(en, vi), translate(text));
}
