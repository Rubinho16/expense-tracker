/**
 * Meta anual de poupança: o teu "normal" (aprendido com os últimos meses), a previsão até ao fim do período,
 * o sinal (no bom caminho, à justa, fora do caminho), uma meta sugerida e a categoria que mais te afasta da meta.
 * Funções puras. Valores em EUR, a parte do utilizador (como o resto da Análise).
 */
import type { Category, ISODate, Settings, Transaction } from '../data/types';
import { expensesByCategory, inRange, monthRange, shiftMonth, totals, type DateRange } from './analysis';
import { round2 } from './money';

/** A primeira versão tinha uma só meta, criada em dezembro de 2026: passa a ser a meta de 2026. */
const LEGACY_GOAL_YEAR = '2026';

/** Metas por ano (`{ "2027": 7000 }`), incluindo a meta única da primeira versão. */
export function goalsOf(s: Pick<Settings, 'savingsGoals' | 'savingsGoal'> | null): Record<string, number> {
  const goals = { ...(s?.savingsGoals ?? {}) };
  if (s?.savingsGoal && !(LEGACY_GOAL_YEAR in goals)) goals[LEGACY_GOAL_YEAR] = s.savingsGoal;
  return goals;
}

/** Meses completos usados para aprender o normal. */
const HISTORY_MONTHS = 6;
/** Com menos meses do que isto, a previsão é proporcional aos dias que passaram. */
const MIN_MONTHS = 3;
/** "À justa": até 10% abaixo da meta. */
const WARN_RATIO = 0.9;

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const dayCount = (from: ISODate, to: ISODate) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/** Até `n` meses completos antes de `month` ("AAAA-MM"), desde a primeira transação; o mais recente primeiro. */
export function historyMonths(txs: Pick<Transaction, 'date'>[], month: string, n = HISTORY_MONTHS): string[] {
  const first = txs.reduce<string | null>((m, t) => (!m || t.date < m ? t.date : m), null);
  if (!first) return [];
  const out: string[] = [];
  for (let m = shiftMonth(month, -1); out.length < n && m >= first.slice(0, 7); m = shiftMonth(m, -1)) out.push(m);
  return out;
}

export interface Habits {
  /** Mediana da poupança mensal. null = histórico curto (menos de 3 meses). */
  saving: number | null;
  /** Mediana das despesas mensais por categoria principal (null = sem categoria). */
  byCategory: Map<string | null, number>;
  months: number;
}

/** O teu normal, aprendido com os meses completos antes de `month`. A mediana ignora meses fora do comum. */
export function habits(txs: Transaction[], categories: Category[], month: string): Habits {
  const ms = historyMonths(txs, month);
  if (ms.length < MIN_MONTHS) return { saving: null, byCategory: new Map(), months: ms.length };
  const per = ms.map((m) => txs.filter((t) => inRange(t, monthRange(m))));
  const cats = per.map((g) => new Map(expensesByCategory(g, categories).map((c) => [c.id, c.total])));
  const ids = new Set(cats.flatMap((m) => [...m.keys()]));
  return {
    saving: round2(median(per.map((g) => totals(g).balance))),
    byCategory: new Map([...ids].map((id) => [id, round2(median(cats.map((m) => m.get(id) ?? 0)))])),
    months: ms.length,
  };
}

/** Meta sugerida: um pouco acima do que costumas poupar (5%), arredondada às centenas. null sem histórico ou sem poupança. */
export function suggestGoal(h: Habits): number | null {
  if (h.saving === null || h.saving <= 0) return null;
  return Math.max(100, Math.round((h.saving * 12 * 1.05) / 100) * 100);
}

export type GoalSignal = 'ok' | 'warn' | 'bad';

export interface Offender {
  id: string | null;
  actual: number;
  normal: number;
  /** Quanto acima do normal (%). null = normalmente não gastas nesta categoria. */
  pct: number | null;
}

export interface GoalStatus {
  /** Meta do período: a anual (Ano) ou 1/12 dela (Mês). */
  target: number;
  saved: number;
  forecast: number;
  signal: GoalSignal;
  /** Categoria mais acima do normal até hoje (só quando o sinal não é verde). */
  offender: Offender | null;
}

/**
 * Estado da meta num ano ou num mês (`bounds` = o período inteiro).
 * Previsão = o que já poupaste + o teu normal mensal × os meses que faltam (com histórico curto: proporcional aos dias).
 */
export function goalStatus(a: {
  annual: number;
  kind: 'year' | 'month';
  bounds: DateRange;
  today: ISODate;
  txs: Transaction[];
  categories: Category[];
  habits: Habits;
}): GoalStatus {
  const months = a.kind === 'year' ? 12 : 1;
  const target = round2(a.annual / (12 / months));
  const total = dayCount(a.bounds.from, a.bounds.to);
  const elapsed = a.today < a.bounds.from ? 0 : Math.min(total, dayCount(a.bounds.from, a.today));
  const cur = a.txs.filter((t) => inRange(t, { from: a.bounds.from, to: a.today < a.bounds.to ? a.today : a.bounds.to }));
  const saved = totals(cur).balance;
  const left = ((total - elapsed) / total) * months;
  const forecast = round2(
    elapsed >= total ? saved : a.habits.saving !== null ? saved + a.habits.saving * left : elapsed > 0 ? (saved * total) / elapsed : 0,
  );
  const ratio = target > 0 ? forecast / target : 1;
  const signal: GoalSignal = ratio >= 1 ? 'ok' : ratio >= WARN_RATIO ? 'warn' : 'bad';

  let offender: Offender | null = null;
  if (signal !== 'ok' && a.habits.saving !== null && elapsed > 0) {
    // Meses começados (as despesas fixas, como a renda, saem no início do mês: não se compara com uma fração).
    const sofar = Math.ceil((elapsed / total) * months);
    for (const c of expensesByCategory(cur, a.categories)) {
      const normal = round2((a.habits.byCategory.get(c.id) ?? 0) * sofar);
      const excess = c.total - normal;
      if (excess >= 20 && c.total > normal * 1.2 && (!offender || excess > offender.actual - offender.normal)) {
        offender = { id: c.id, actual: c.total, normal, pct: normal > 0 ? Math.round((c.total / normal - 1) * 100) : null };
      }
    }
  }
  return { target, saved, forecast, signal, offender };
}
