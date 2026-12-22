/** Operações puras sobre o rascunho (a janela de validação usa-as e guarda o resultado). */
import type { CategoryRule, ConfidenceLevel, DescriptionRule, DraftRow, ImportDraft, TxType } from '../data/types';
import { classify, typeHint } from '../domain/classify';
import { descKey, findDescriptionRule } from '../domain/descriptionRules';
import { normalizeMerchant } from '../domain/merchant';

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

/* ───────────── Descrições ───────────── */

/** Descrição tal como veio no CSV. */
export const csvDescription = (r: DraftRow): string => r.originalDescription ?? r.description;

/** Outras linhas (não comissões) com a mesma descrição original no CSV. */
export const sameDescriptionRows = (d: ImportDraft, row: DraftRow): DraftRow[] => {
  const k = descKey(csvDescription(row));
  return d.rows.filter((r) => r.id !== row.id && !r.isFee && descKey(csvDescription(r)) === k);
};

/**
 * Muda a descrição das linhas. O comerciante passa a ser o da nova descrição (é por ele que a app aprende
 * as categorias) e, se o utilizador ainda não escolheu categoria nem tipo à mão, a sugestão é recalculada.
 * As comissões da mesma linha do CSV acompanham ("Comissão: <nova descrição>").
 */
export function renameRows(d: ImportDraft, ids: string[], description: string, catRules: CategoryRule[], ruleId?: string | null): ImportDraft {
  const text = description.trim();
  if (!text) return d;
  const set = new Set(ids);
  const lines = new Set(d.rows.filter((r) => set.has(r.id) && !r.isFee).map((r) => r.line));
  const hasTypeColumn = !!d.profile.columnMap.type;
  return {
    ...d,
    rows: d.rows.map((r) => {
      if (r.isFee) {
        if (!lines.has(r.line)) return r;
        const i = r.description.indexOf(': ');
        return { ...r, description: (i >= 0 ? r.description.slice(0, i + 2) : '') + text };
      }
      if (!set.has(r.id)) return r;
      const original = csvDescription(r);
      const merchant = normalizeMerchant(text);
      const base: DraftRow = { ...r, description: text, merchant };
      if (text === original) delete base.originalDescription;
      else base.originalDescription = original;
      if (ruleId) base.descriptionRuleId = ruleId;
      else delete base.descriptionRuleId;
      if (r.reason.key === 'reason.manual' || r.typeTouched) return base; // respeita o que o utilizador já escolheu
      const c = classify({ merchant, amount: r.amount, hint: typeHint(r.typeRaw, r.amount, d.profile.options.transferTypes, hasTypeColumn) }, catRules);
      return {
        ...base,
        type: c.type,
        typeForced: c.typeForced,
        categoryId: c.categoryId,
        suggestedCategoryId: c.categoryId,
        confidence: c.confidence,
        level: c.level,
        reason: c.reason,
      };
    }),
  };
}

/**
 * Aplica as regras de descrição às linhas do rascunho. Não mexe em linhas renomeadas à mão.
 * Devolve o mesmo objeto se nada mudou.
 */
export function applyDescriptionRules(d: ImportDraft, descRules: DescriptionRule[], catRules: CategoryRule[]): ImportDraft {
  if (!descRules.length) return d;
  let out = d;
  for (const r of d.rows) {
    if (r.isFee) continue;
    if (r.originalDescription !== undefined && !r.descriptionRuleId) continue;
    const rule = findDescriptionRule(csvDescription(r), descRules);
    if (!rule || (r.description === rule.replacement && r.descriptionRuleId === rule.id)) continue;
    out = renameRows(out, [r.id], rule.replacement, catRules, rule.id);
  }
  return out;
}
