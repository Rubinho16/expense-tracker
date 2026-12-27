/**
 * Módulo 2 (Análise): totais, categorias, evolução mensal e comparação com o período anterior.
 * Funções puras. Valores em EUR e sempre a parte do utilizador (`myBase`, ver docs/data-model.md):
 *   despesas  = −Σ myBase das despesas (os reembolsos abatem)
 *   receitas  =  Σ myBase das receitas
 *   saldo     = receitas − despesas
 *   investido = −Σ amountBase dos investimentos (contribuições − resgates)
 * As transferências não contam.
 */
import type { Category, ISODate, Transaction } from '../data/types';
import { addDays } from './clock';
import { round2 } from './money';
import { myBase } from './share';
import { pad2 } from './text';

export interface DateRange {
  from: ISODate;
  to: ISODate;
}

export interface Totals {
  expense: number;
  income: number;
  balance: number;
  invested: number;
  /** Investimentos: dinheiro posto na corretora e dinheiro retirado (ambos positivos). */
  contributed: number;
  withdrawn: number;
}

export const inRange = (tx: Pick<Transaction, 'date'>, r: DateRange | null): boolean => !r || (tx.date >= r.from && tx.date <= r.to);

export function totals(txs: Transaction[]): Totals {
  let expense = 0;
  let income = 0;
  let contributed = 0;
  let withdrawn = 0;
  for (const t of txs) {
    if (t.type === 'expense') expense -= myBase(t);
    else if (t.type === 'income') income += myBase(t);
    else if (t.type === 'investment') {
      if (t.amountBase < 0) contributed -= t.amountBase;
      else withdrawn += t.amountBase;
    }
  }
  return {
    expense: round2(expense),
    income: round2(income),
    balance: round2(income - expense),
    invested: round2(contributed - withdrawn),
    contributed: round2(contributed),
    withdrawn: round2(withdrawn),
  };
}

/* ───────────── Categorias ───────────── */

export interface CategoryTotal {
  /** null = sem categoria. */
  id: string | null;
  total: number;
  /** Subcategorias (e a parte lançada na própria principal, com id da principal), maiores primeiro. */
  children: { id: string; total: number }[];
}

/**
 * Despesas por categoria principal (as subcategorias somam na principal), maiores primeiro.
 * Ficam de fora as categorias com total 0. Uma categoria só com reembolsos fica com total negativo.
 */
export function expensesByCategory(txs: Transaction[], categories: Category[]): CategoryTotal[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const roots = new Map<string | null, Map<string, number>>();
  for (const t of txs) {
    if (t.type !== 'expense') continue;
    const cat = t.categoryId ? byId.get(t.categoryId) : undefined;
    const rootId = !cat ? null : cat.parentId && byId.has(cat.parentId) ? cat.parentId : cat.id;
    const leaf = cat ? cat.id : '';
    const m = roots.get(rootId) ?? new Map<string, number>();
    m.set(leaf, (m.get(leaf) ?? 0) - myBase(t));
    roots.set(rootId, m);
  }
  const out: CategoryTotal[] = [];
  for (const [id, leaves] of roots) {
    const total = round2([...leaves.values()].reduce((s, v) => s + v, 0));
    if (total === 0) continue;
    const children = id === null ? [] : [...leaves.entries()].map(([cid, v]) => ({ id: cid, total: round2(v) })).filter((c) => c.total !== 0);
    // Sem subcategorias (só lançamentos na principal), não há detalhe a mostrar.
    const detail = children.length === 1 && children[0].id === id ? [] : children.sort((a, b) => b.total - a.total);
    out.push({ id, total, children: detail });
  }
  return out.sort((a, b) => b.total - a.total);
}

/* ───────────── Meses ───────────── */

const ym = (iso: string) => iso.slice(0, 7);
const daysInMonth = (y: number, m: number) => new Date(y, m, 0).getDate();

/** "2026-12" + n meses -> "AAAA-MM". */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export interface MonthTotals extends Totals {
  month: string;
}

/** Os `count` meses que acabam em `lastMonth` ("AAAA-MM"), do mais antigo para o mais recente. */
export function monthly(txs: Transaction[], lastMonth: string, count = 12): MonthTotals[] {
  const first = shiftMonth(lastMonth, -(count - 1));
  const groups = new Map<string, Transaction[]>();
  for (const t of txs) {
    const k = ym(t.date);
    if (k < first || k > lastMonth) continue;
    const g = groups.get(k);
    if (g) g.push(t);
    else groups.set(k, [t]);
  }
  return Array.from({ length: count }, (_, i) => {
    const month = shiftMonth(first, i);
    return { month, ...totals(groups.get(month) ?? []) };
  });
}

/** Primeiro e último dia de um mês "AAAA-MM". */
export function monthRange(month: string): DateRange {
  const [y, m] = month.split('-').map(Number);
  return { from: `${month}-01`, to: `${month}-${pad2(daysInMonth(y, m))}` };
}

/* ───────────── Período da Análise: ano, mês ou datas ───────────── */

export type PeriodKind = 'year' | 'month' | 'custom';
export const PERIOD_KINDS: PeriodKind[] = ['year', 'month', 'custom'];

export interface AnalysisPeriod {
  kind: PeriodKind;
  /** Ano civil (kind = 'year'). */
  year: number;
  /** "AAAA-MM" (kind = 'month'). */
  month: string;
  /** Datas à escolha (kind = 'custom'; vazio = sem limite). */
  from: string;
  to: string;
}

export const defaultPeriod = (today: ISODate): AnalysisPeriod => ({ kind: 'month', year: Number(today.slice(0, 4)), month: today.slice(0, 7), from: '', to: '' });

/** Limites do período escolhido (antes de cortar em hoje). null = sem limites. */
export function periodBounds(p: AnalysisPeriod): { from: string; to: string } | null {
  if (p.kind === 'year') return { from: `${p.year}-01-01`, to: `${p.year}-12-31` };
  if (p.kind === 'month') return monthRange(p.month);
  return p.from || p.to ? { from: p.from, to: p.to } : null;
}

/** Ano ou mês seguinte (n = 1) ou anterior (n = −1). Ao mudar de mês, o ano acompanha. */
export function stepPeriod(p: AnalysisPeriod, n: number): AnalysisPeriod {
  if (p.kind === 'year') return { ...p, year: p.year + n };
  if (p.kind === 'month') {
    const month = shiftMonth(p.month, n);
    return { ...p, month, year: Number(month.slice(0, 4)) };
  }
  return p;
}

/** Só se avança até ao ano ou mês de hoje. */
export const canStepForward = (p: AnalysisPeriod, today: ISODate): boolean =>
  p.kind === 'year' ? p.year < Number(today.slice(0, 4)) : p.kind === 'month' ? p.month < today.slice(0, 7) : false;

/* ───────────── Período e período anterior ───────────── */

/** Data válida: "2026-11-31" -> "2026-11-30". */
function clampDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}-${pad2(m)}-${pad2(Math.min(d, daysInMonth(y, m)))}`;
}

/** Início de um período sem data inicial ("até dia X"). Sem período anterior para comparar. */
export const OPEN_START = '0000-01-01';

/**
 * O período efetivo: datas válidas e nunca para lá de hoje (num mês a decorrer, conta até hoje).
 * Um período só no futuro fica como foi escolhido. null = sem limites (Tudo).
 */
export function effectiveRange(r: { from: string; to: string } | null, today: ISODate): DateRange | null {
  if (!r || (!r.from && !r.to)) return null;
  const from = r.from ? clampDay(r.from) : OPEN_START;
  const capped = r.to && r.to < today ? r.to : today;
  const to = clampDay(capped >= from ? capped : r.to || from);
  return { from, to };
}

const isMonthStart = (iso: string) => iso.endsWith('-01');
const isMonthEnd = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return d === daysInMonth(y, m);
};
const monthsBetween = (a: string, b: string) => {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am) + 1;
};

/** Mesma data, `n` meses antes; no fim do mês, fica no fim do mês ("31/03" -> "28/02"). */
function monthsBack(iso: string, n: number, keepMonthEnd: boolean): string {
  const target = shiftMonth(ym(iso), -n);
  const [y, m] = target.split('-').map(Number);
  const day = keepMonthEnd ? daysInMonth(y, m) : Math.min(Number(iso.slice(8, 10)), daysInMonth(y, m));
  return `${target}-${pad2(day)}`;
}

/**
 * Período anterior com a mesma duração, para comparar.
 * - Começa no dia 1: recua os mesmos meses e compara até ao mesmo dia
 *   (este mês até dia 26 -> mês passado até dia 26; este ano até hoje -> ano passado até à mesma data).
 * - Outros períodos: os mesmos dias imediatamente antes (últimos 30 dias -> os 30 dias anteriores).
 */
export function previousRange(r: DateRange): DateRange {
  if (isMonthStart(r.from)) {
    const n = monthsBetween(r.from, r.to);
    return { from: monthsBack(r.from, n, false), to: monthsBack(r.to, n, isMonthEnd(r.to)) };
  }
  const days = Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86_400_000);
  const to = addDays(r.from, -1);
  return { from: addDays(to, -days), to };
}

/** Variação em percentagem (null se não houver base de comparação). */
export function change(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}
