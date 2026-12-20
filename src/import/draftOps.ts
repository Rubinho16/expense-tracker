/** Operações puras sobre o rascunho (a janela de validação usa-as e guarda o resultado). */
import type { ConfidenceLevel, DraftRow, ImportDraft, TxType } from '../data/types';

export const needsCategory = (r: DraftRow): boolean => r.included && r.type !== 'transfer' && !r.categoryId;

export const effectiveLevel = (r: DraftRow): ConfidenceLevel => (needsCategory(r) ? 'low' : r.level);

/** Linhas ignoradas: estado do CSV ≠ COMPLETED, ou excluídas pelo utilizador. */
export const isIgnoredView = (r: DraftRow): boolean => r.origin === 'ignored' || (r.origin === 'ok' && !r.included);

export interface DraftStats {
  total: number;
  high: number;
  medium: number;
  low: number;
  ignored: number;
  duplicates: number;
  errors: number;
  included: number;
  /** Linhas incluídas que ainda precisam de categoria. */
  blocking: number;
}

export function stats(d: ImportDraft): DraftStats {
  const s: DraftStats = {
    total: d.rows.length + d.errors.length,
    high: 0, medium: 0, low: 0, ignored: 0, duplicates: 0, errors: d.errors.length, included: 0, blocking: 0,
  };
  for (const r of d.rows) {
    if (r.origin === 'duplicate') s.duplicates++;
    if (isIgnoredView(r)) s.ignored++;
    if (!r.included) continue;
    s.included++;
    const lv = effectiveLevel(r);
    s[lv]++;
    if (lv === 'low') s.blocking++;
  }
  return s;
}

const map = (d: ImportDraft, ids: string[], fn: (r: DraftRow) => DraftRow): ImportDraft => {
  const set = new Set(ids);
  return { ...d, rows: d.rows.map((r) => (set.has(r.id) ? fn(r) : r)) };
};

const manual = { key: 'reason.manual' } as const;

export const setCategory = (d: ImportDraft, ids: string[], categoryId: string): ImportDraft =>
  map(d, ids, (r) => ({ ...r, categoryId, confidence: 1, level: 'high', reason: { ...manual } }));

export const setType = (d: ImportDraft, ids: string[], type: TxType): ImportDraft =>
  map(d, ids, (r) => ({
    ...r,
    type,
    typeTouched: true,
    categoryId: type === 'transfer' ? null : r.categoryId,
    ...(type === 'transfer' || r.categoryId ? { confidence: 1, level: 'high' as const, reason: { ...manual } } : {}),
  }));

export const setIncluded = (d: ImportDraft, ids: string[], included: boolean): ImportDraft => map(d, ids, (r) => ({ ...r, included }));

/** Outras linhas incluídas do mesmo comerciante com uma categoria diferente. */
export const similarRows = (d: ImportDraft, row: DraftRow): DraftRow[] =>
  d.rows.filter((r) => r.id !== row.id && r.included && r.merchant === row.merchant && r.categoryId !== row.categoryId && r.type !== 'transfer');

/** Pede atenção primeiro: sem categoria, depois pela confiança ascendente, depois pela ordem do ficheiro. */
export function sortForReview(rows: DraftRow[]): DraftRow[] {
  const score = (r: DraftRow) => (needsCategory(r) ? -1 : r.confidence);
  return [...rows].sort((a, b) => score(a) - score(b) || a.line - b.line);
}

export type Filter = 'review' | 'high' | 'medium' | 'low' | 'ignored' | 'duplicates' | 'errors';

export function filterRows(d: ImportDraft, f: Filter): DraftRow[] {
  switch (f) {
    case 'review': return sortForReview(d.rows.filter((r) => r.included));
    case 'high': case 'medium': case 'low': return sortForReview(d.rows.filter((r) => r.included && effectiveLevel(r) === f));
    case 'ignored': return d.rows.filter(isIgnoredView);
    case 'duplicates': return d.rows.filter((r) => r.origin === 'duplicate');
    case 'errors': return [];
  }
}
