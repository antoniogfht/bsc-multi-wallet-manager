import { createElement, Fragment, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { fill, SLOT, vietnameseOf } from '../../../shared/i18n.ts';
import type { Lang } from '../../../shared/i18n.ts';
import { WEB } from './version.ts';
import { UI_VI } from './vi.ts';
import { WEB_TEXT } from './webText.ts';

/** An English interface text that has a Vietnamese translation. */
export type UiText = keyof typeof UI_VI;

/**
 * The app always opens in English. The choice is kept only in the current tab, so that reloading the
 * page does not change the language. The only values stored are 'en' and 'vi'.
 */
const STORAGE_KEY = 'bmw-lang';

function savedLang(): Lang {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) === 'vi' ? 'vi' : 'en';
  } catch {
    return 'en';
  }
}

let lang: Lang = savedLang();
document.documentElement.lang = lang;
const listeners = new Set<() => void>();

export const getLang = (): Lang => lang;

/** Symbol of the selected network's own coin, such as BNB or ETH. It stands for `{coin}` in every interface text. */
export let coin = 'ETH';

/** Called when a new state arrives, before anything is drawn with it. */
export function setCoin(symbol: string): void {
  coin = symbol;
}

export function setLang(next: Lang): void {
  lang = next;
  document.documentElement.lang = next;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, next);
  } catch {
    // The browser blocks storage: the language still changes, it just returns to English on reload.
  }
  listeners.forEach((l) => l());
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** A component that calls this hook is drawn again when the language changes. */
export const useLang = (): Lang => useSyncExternalStore(subscribe, getLang);

function template(key: UiText): string {
  const text = (WEB && WEB_TEXT[key]) || key;
  return (lang === 'vi' ? UI_VI[text] : text).replaceAll('{coin}', () => coin);
}

/** Interface text in the selected language. */
export const tr = (key: UiText, ...args: (string | number)[]): string => fill(template(key), args);

/** Like tr(), but the arguments can be interface elements, such as bold text or a link inside a sentence. */
export function rich(key: UiText, ...args: ReactNode[]): ReactNode[] {
  const text = template(key);
  const parts: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(SLOT)) {
    const value = args[Number(m[1])];
    parts.push(text.slice(at, m.index), m[2] === undefined ? value : Number(value) === 1 ? m[2] : m[3]);
    at = m.index + m[0].length;
  }
  parts.push(text.slice(at));
  return parts.map((part, i) => createElement(Fragment, { key: i }, part));
}

/** Sentences produced by the server: errors, warnings, the reason for each wallet, the current scan step. */
export const say = (text: string): string => (lang === 'vi' ? vietnameseOf(text) : text);

/** Token names come from contracts and are never translated, except the word the app uses when there is no name. */
export const tokenName = (name: string): string => (name === 'Unnamed' ? say(name) : name);
