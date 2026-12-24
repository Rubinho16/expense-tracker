import type { TxType } from '../data/types';
import { addDays } from '../domain/clock';

/** Valor de categoria/conta para "sem categoria" / "sem conta". */
export const NONE = '__none__';

export type Period = 'all' | 'month' | 'lastMonth' | 'days30' | 'year' | 'custom';

export interface TxFilters {
  query: string;
  cats: string[];
  types: TxType[];
  accs: string[];
  period: Period;
  /** Só com period = 'custom' (AAAA-MM-DD, vazio = sem limite). */
  from: string;
  to: string;
}

export const EMPTY_FILTERS: TxFilters = { query: '', cats: [], types: [], accs: [], period: 'all', from: '', to: '' };

const KEY = 'tx-filters';

/** Os filtros ficam guardados na sessão: sair do ecrã e voltar não os apaga. */
export function loadFilters(): TxFilters {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? { ...EMPTY_FILTERS, ...(JSON.parse(raw) as Partial<TxFilters>) } : { ...EMPTY_FILTERS };
  } catch {
    return { ...EMPTY_FILTERS };
  }
}
export function saveFilters(f: TxFilters): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(f));
  } catch {
    /* sem armazenamento: os filtros só vivem enquanto o ecrã está aberto */
  }
}

/** Intervalo de datas do período (comparação de texto AAAA-MM-DD). null = sem limite. */
export function periodRange(f: Pick<TxFilters, 'period' | 'from' | 'to'>, today: string): { from: string; to: string } | null {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const pad = (n: number) => String(n).padStart(2, '0');
  switch (f.period) {
    case 'month': return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-31` };
    case 'lastMonth': {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      return { from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-31` };
    }
    case 'days30': return { from: addDays(today, -29), to: today };
    case 'year': return { from: `${y}-01-01`, to: `${y}-12-31` };
    case 'custom': return f.from || f.to ? { from: f.from, to: f.to } : null;
    default: return null;
  }
}

/** Quantos grupos de filtros estão ativos (a pesquisa não conta: tem o seu campo). */
export const activeFilterCount = (f: TxFilters): number => f.cats.length + f.types.length + f.accs.length + (f.period === 'all' || (f.period === 'custom' && !f.from && !f.to) ? 0 : 1);
