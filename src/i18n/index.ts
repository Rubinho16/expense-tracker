import { pt, type Dict } from './pt';
import { en } from './en';
import type { Language } from '../data/types';

export type Key = keyof Dict;
const dicts: Record<Language, Dict> = { 'pt-PT': pt, en };

let current: Language = 'pt-PT';

export function setLanguage(l: Language): void {
  current = l;
  if (typeof document !== 'undefined') document.documentElement.lang = l;
}
export const getLanguage = (): Language => current;

export function detectLanguage(): Language {
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'pt-PT';
  return nav.toLowerCase().startsWith('pt') ? 'pt-PT' : 'en';
}

/** Como t(), mas usa a variante "<chave>One" quando n é 1 (se existir). */
export function tn(key: Key, n: number, params?: Record<string, string | number>): string {
  const one = (key + 'One') as Key;
  return t(n === 1 && one in dicts[current] ? one : key, { n, ...(params ?? {}) });
}

export function t(key: Key, params?: Record<string, string | number>): string {
  let s: string = dicts[current][key] ?? dicts['pt-PT'][key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) s = s.split(`{${k}}`).join(String(v));
  return s;
}
