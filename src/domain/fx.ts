/**
 * Taxas de câmbio do BCE via Frankfurter (https://frankfurter.dev). Único pedido de rede da app.
 * Convenção: fxRate = unidades da moeda por 1 EUR. amountBase = amount / fxRate.
 */
import { getCachedFx, listCachedFx, listFxPendingTransactions, putCachedFx, updateTransaction } from '../data/repository';
import type { FxRate, ISODate } from '../data/types';
import { todayIso } from './clock';
import { round2 } from './money';

const API = 'https://api.frankfurter.dev/v1';
const TIMEOUT_MS = 5000;

export interface FxQuote {
  /** Unidades da moeda por 1 EUR. 0 = indisponível. */
  rate: number;
  rateDate: ISODate;
  pending: boolean;
}

interface FrankfurterResponse {
  date: string;
  rates: Record<string, number>;
}

export type FxFetcher = (url: string) => Promise<FrankfurterResponse>;

const defaultFetcher: FxFetcher = async (url) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as FrankfurterResponse;
  } finally {
    clearTimeout(timer);
  }
};

let fetcher: FxFetcher = defaultFetcher;
/** Depois de uma falha de rede, não volta a tentar durante 60 s (evita esperar 5 s por cada linha de um CSV). */
let lastFailure = 0;
const COOLDOWN_MS = 60_000;

export function setFxFetcher(f: FxFetcher | null): void {
  fetcher = f ?? defaultFetcher;
  lastFailure = 0;
}

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export function convertToBase(amount: number, rate: number): number {
  return rate > 0 ? round2(amount / rate) : 0;
}

/** Converte para EUR com a taxa mais recente em cache de cada moeda (null = moeda sem taxa conhecida). */
export function eurConverter(cache: FxRate[]): (amount: number, currency: string) => number | null {
  const latest = new Map<string, number>();
  for (const r of [...cache].sort((a, b) => b.date.localeCompare(a.date))) {
    for (const [cur, rate] of Object.entries(r.rates)) if (rate > 0 && !latest.has(cur)) latest.set(cur, rate);
  }
  return (amount, currency) => {
    if (currency === 'EUR') return amount;
    const rate = latest.get(currency);
    return rate ? convertToBase(amount, rate) : null;
  };
}

/** Vai buscar as taxas de uma data (ou as mais recentes se a data for hoje ou futura) e guarda em cache. */
async function fetchAndCache(requested: ISODate, today: ISODate): Promise<{ rates: Record<string, number>; ecbDate: ISODate } | null> {
  if (isOffline() || Date.now() - lastFailure < COOLDOWN_MS) return null;
  try {
    const path = requested >= today ? 'latest' : requested;
    const data = await fetcher(`${API}/${path}?base=EUR`);
    await putCachedFx({ date: requested, base: 'EUR', rates: data.rates, ecbDate: data.date });
    return { rates: data.rates, ecbDate: data.date };
  } catch {
    lastFailure = Date.now();
    return null;
  }
}

export async function getQuote(currency: string, date: ISODate, today: ISODate = todayIso()): Promise<FxQuote> {
  if (currency === 'EUR') return { rate: 1, rateDate: date, pending: false };
  const requested = date > today ? today : date;

  const cached = await getCachedFx(requested);
  if (cached?.rates[currency]) {
    return { rate: cached.rates[currency], rateDate: cached.ecbDate ?? cached.date, pending: false };
  }

  const fresh = await fetchAndCache(requested, today);
  if (fresh?.rates[currency]) return { rate: fresh.rates[currency], rateDate: fresh.ecbDate, pending: false };

  // Sem rede: usa a taxa conhecida mais próxima da data pedida e marca como pendente.
  const all = (await listCachedFx()).filter((r) => r.rates[currency]);
  if (all.length) {
    const dist = (d: string) => Math.abs(Date.parse(d) - Date.parse(requested));
    const best = all.reduce((a, b) => (dist(b.date) < dist(a.date) ? b : a));
    return { rate: best.rates[currency], rateDate: best.ecbDate ?? best.date, pending: true };
  }
  return { rate: 0, rateDate: requested, pending: true };
}

/** Recalcula as transações com `fxPending` usando a taxa da data correta. Devolve quantas foram corrigidas. */
export async function resolvePendingFx(today: ISODate = todayIso()): Promise<number> {
  if (isOffline()) return 0;
  const pending = await listFxPendingTransactions();
  let fixed = 0;
  for (const tx of pending) {
    const q = await getQuote(tx.currency, tx.date, today);
    if (q.pending) continue;
    await updateTransaction(tx.id, {
      fxRate: q.rate,
      fxRateDate: q.rateDate,
      amountBase: convertToBase(tx.amount, q.rate),
      fxPending: false,
    });
    fixed++;
  }
  return fixed;
}

/** Guarda em cache as taxas mais recentes (para haver alguma taxa conhecida quando estiver offline). */
export async function prefetchLatest(today: ISODate = todayIso()): Promise<void> {
  if (await getCachedFx(today)) return;
  await fetchAndCache(today, today);
}
