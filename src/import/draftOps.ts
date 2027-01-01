/** Operações puras sobre o rascunho (a janela de validação usa-as e guarda o resultado). */
import { usesCategory, type Category, type CategoryRule, type ConfidenceLevel, type DescriptionRule, type DraftRow, type ImportDraft, type TxType } from '../data/types';
import { categoryLabel, resolveCategoryName } from '../domain/categories';
import { classify, typeHint } from '../domain/classify';
import { descKey, findDescriptionRule } from '../domain/descriptionRules';
import { normalizeMerchant } from '../domain/merchant';
import { stripAccents } from '../domain/text';

/** A linha ainda precisa de uma decisão: categoria, ou o que significa o Tipo do ficheiro. */
export const needsCategory = (r: DraftRow): boolean =>
  r.included && (!!r.typeRawUnknown || !!r.incomingAsk || !!r.dupAsk || (usesCategory(r.type) && !r.categoryId));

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
  /** Linhas parecidas com transações já registadas (mesmo montante, ±2 dias). */
  possibleDup: number;
  included: number;
  /** Linhas incluídas que ainda precisam de categoria. */
  blocking: number;
}

export function stats(d: ImportDraft): DraftStats {
  const s: DraftStats = {
    total: d.rows.length + d.errors.length,
    high: 0, medium: 0, low: 0, ignored: 0, duplicates: 0, errors: d.errors.length, possibleDup: 0, included: 0, blocking: 0,
  };
  for (const r of d.rows) {
    if (r.origin === 'duplicate') s.duplicates++;
    if (r.possibleManualDuplicateId && r.origin === 'ok') s.possibleDup++;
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

const dropFileCategory = (r: DraftRow): DraftRow => {
  if (!r.fileCategory) return r;
  const next = { ...r };
  delete next.fileCategory;
  return next;
};

export const setCategory = (d: ImportDraft, ids: string[], categoryId: string): ImportDraft =>
  map(d, ids, (r) => ({ ...dropFileCategory(r), categoryId, confidence: 1, level: 'high', reason: { ...manual } }));

export const setType = (d: ImportDraft, ids: string[], type: TxType): ImportDraft =>
  map(d, ids, (r) => r.typeRawUnknown ? applyKind(r, type, null) : r.incomingAsk ? answerOne(r, type === 'transfer' ? 'transfer' : 'income', null, null) : ({
    ...(!usesCategory(type) ? dropFileCategory(r) : r),
    type,
    typeTouched: true,
    categoryId: usesCategory(type) ? r.categoryId : null,
    ...(!usesCategory(type) || r.categoryId ? { confidence: 1, level: 'high' as const, reason: { ...manual } } : {}),
  }));

export const setIncluded = (d: ImportDraft, ids: string[], included: boolean): ImportDraft => map(d, ids, (r) => ({ ...r, included }));
/** A outra conta de uma transferência ou a corretora de um investimento (null = nenhuma). */
export const setCounterAccount = (d: ImportDraft, ids: string[], accountId: string | null): ImportDraft =>
  map(d, ids, (r) => ({ ...r, counterAccountId: accountId }));

/** Outras linhas incluídas do mesmo comerciante com uma categoria diferente. */
export const similarRows = (d: ImportDraft, row: DraftRow): DraftRow[] =>
  d.rows.filter((r) => r.id !== row.id && r.included && r.merchant === row.merchant && r.categoryId !== row.categoryId && usesCategory(r.type));

/** Pede atenção primeiro: sem categoria, depois pela confiança ascendente, depois pela ordem do ficheiro. */
export function sortForReview(rows: DraftRow[]): DraftRow[] {
  const score = (r: DraftRow) => (needsCategory(r) ? -1 : r.confidence);
  return [...rows].sort((a, b) => score(a) - score(b) || a.line - b.line);
}

export type Filter = 'review' | 'high' | 'medium' | 'low' | 'ignored' | 'duplicates' | 'possibleDup' | 'errors';

export function filterRows(d: ImportDraft, f: Filter): DraftRow[] {
  switch (f) {
    case 'review': return sortForReview(d.rows.filter((r) => r.included));
    case 'high': case 'medium': case 'low': return sortForReview(d.rows.filter((r) => r.included && effectiveLevel(r) === f));
    case 'ignored': return d.rows.filter(isIgnoredView);
    case 'duplicates': return d.rows.filter((r) => r.origin === 'duplicate');
    case 'possibleDup': return d.rows.filter((r) => r.possibleManualDuplicateId && r.origin === 'ok');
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
      // respeita o que o utilizador (ou o ficheiro) já escolheu
      if (r.reason.key === 'reason.manual' || r.reason.key === 'reason.fromFile' || r.fileCategory || r.typeTouched) return base;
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

/* ───────────── Categorias indicadas no ficheiro ───────────── */

export interface MissingCategory {
  name: string;
  sub: string | null;
  /** Quantas linhas usam esta categoria. */
  count: number;
}

const mKey = (m: { name: string; sub: string | null }) =>
  stripAccents(`${m.name}|${m.sub ?? ''}`).toLocaleLowerCase();

/** Categorias do ficheiro que ainda não existem na app (sem repetidos, por ordem de uso). */
export function missingCategories(d: ImportDraft): MissingCategory[] {
  const m = new Map<string, MissingCategory>();
  for (const r of d.rows) {
    if (!r.fileCategory) continue;
    const k = mKey(r.fileCategory);
    const cur = m.get(k);
    if (cur) cur.count++;
    else m.set(k, { ...r.fileCategory, count: 1 });
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Depois de criar categorias: as linhas com categoria do ficheiro por resolver passam a tê-la.
 * Devolve o mesmo objeto se nada mudou.
 */
export function resolveFileCategories(d: ImportDraft, cats: Category[]): ImportDraft {
  if (!d.rows.some((r) => r.fileCategory)) return d;
  const byId = new Map(cats.map((c) => [c.id, c]));
  let changed = false;
  const rows = d.rows.map((r) => {
    if (!r.fileCategory) return r;
    const res = resolveCategoryName(cats, r.fileCategory.name, r.fileCategory.sub);
    if (!res || !('id' in res)) return r;
    changed = true;
    const next: DraftRow = {
      ...r,
      categoryId: res.id,
      suggestedCategoryId: res.id,
      confidence: 1,
      level: 'high',
      reason: { key: 'reason.fromFile', params: { name: categoryLabel(byId, res.id) } },
    };
    delete next.fileCategory;
    return next;
  });
  return changed ? { ...d, rows } : d;
}

/* ───────────── Tipos do ficheiro que a app não conhece ───────────── */

export type FileKind = TxType | 'refund';

const kindKey = (s: string) => s.trim().toLocaleLowerCase();

/** Valores da coluna Tipo que a app não conhece, com quantas linhas os usam. */
export function unknownTypes(d: ImportDraft): { value: string; count: number }[] {
  const m = new Map<string, { value: string; count: number }>();
  for (const r of d.rows) {
    if (!r.typeRawUnknown) continue;
    const k = kindKey(r.typeRawUnknown);
    const cur = m.get(k);
    if (cur) cur.count++;
    else m.set(k, { value: r.typeRawUnknown, count: 1 });
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

/** Sugestão para um tipo desconhecido (investimentos e poupanças: transferência). */
export function guessKind(value: string): FileKind {
  const k = stripAccents(value).toLowerCase();
  if (/invest|bolsa|stock|crypto|cripto|etf|acoes|corretora|broker/.test(k)) return 'investment';
  if (/poupanc|saving|aplicac|deposito a prazo/.test(k)) return 'transfer';
  return 'expense';
}

/** Aplica um tipo a uma linha: acerta o sinal do montante (como na importação) e reavalia a confiança. */
function applyKind(r: DraftRow, kind: FileKind, byId: Map<string, Category> | null): DraftRow {
  const abs = Math.abs(r.amount);
  const absBase = Math.abs(r.amountBase);
  const type: TxType = kind === 'refund' ? 'expense' : kind;
  // No ficheiro, o tipo dá o sinal: despesas e investimentos (contribuições) saem; transferências mantêm o sentido.
  const sign = kind === 'expense' || kind === 'investment' ? -1 : kind === 'transfer' ? Math.sign(r.amount) || 1 : 1;
  const next: DraftRow = {
    ...r,
    type,
    typeForced: !usesCategory(type),
    typeTouched: true,
    amount: sign * abs,
    amountBase: sign * absBase,
    categoryId: usesCategory(type) ? r.categoryId : null,
  };
  delete next.typeRawUnknown;
  if (!usesCategory(type)) return { ...next, confidence: 0.9, level: 'high', reason: { key: 'reason.manual' } };
  if (next.categoryId)
    return {
      ...next,
      confidence: 1,
      level: 'high',
      reason: byId ? { key: 'reason.fromFile', params: { name: categoryLabel(byId, next.categoryId) } } : { key: 'reason.manual' },
    };
  return { ...next, confidence: 0.2, level: 'low', reason: { key: 'reason.manual' } };
}

/** Diz o que significa cada tipo desconhecido (por exemplo "investment" → transferência) e aplica-o às linhas. */
export function applyTypeMapping(d: ImportDraft, mapping: Record<string, FileKind>, cats: Category[]): ImportDraft {
  const byId = new Map(cats.map((c) => [c.id, c]));
  const m = new Map(Object.entries(mapping).map(([k, v]) => [kindKey(k), v]));
  return {
    ...d,
    rows: d.rows.map((r) => {
      const kind = r.typeRawUnknown ? m.get(kindKey(r.typeRawUnknown)) : undefined;
      return kind ? applyKind(r, kind, byId) : r;
    }),
  };
}

/* ───────────── Entradas numa conta com "perguntar sempre" ───────────── */

/** Entradas por decidir (as que têm sugestão de par são tratadas primeiro pela sugestão). */
export const incomingRows = (d: ImportDraft): DraftRow[] => d.rows.filter((r) => r.incomingAsk && r.included && !r.pairSuggestion);

/** Sugestão: o tipo que a app já aprendeu para este remetente (ou transferência, por defeito). */
export const incomingSuggestion = (r: DraftRow): 'income' | 'transfer' => (r.type === 'income' && r.categoryId ? 'income' : 'transfer');

function answerOne(r: DraftRow, kind: 'income' | 'transfer', from: string | null, byId: Map<string, Category> | null): DraftRow {
  const next: DraftRow = { ...r, typeTouched: true, typeForced: false };
  delete next.incomingAsk;
  if (kind === 'transfer') return { ...next, type: 'transfer', categoryId: null, counterAccountId: from, confidence: 1, level: 'high', reason: { key: 'reason.manual' } };
  const withCat = { ...next, type: 'income' as const };
  if (withCat.categoryId)
    return { ...withCat, confidence: 1, level: 'high', reason: byId ? { key: 'reason.fromFile', params: { name: categoryLabel(byId, withCat.categoryId) } } : { key: 'reason.manual' } };
  return { ...withCat, confidence: 0.2, level: 'low', reason: { key: 'reason.manual' } };
}

/** Responde à pergunta das entradas: receita (fica a precisar de categoria, se não tiver) ou transferência de outra conta. */
export function answerIncoming(d: ImportDraft, answers: Record<string, { kind: 'income' | 'transfer'; from?: string | null }>, cats: Category[]): ImportDraft {
  const byId = new Map(cats.map((c) => [c.id, c]));
  return { ...d, rows: d.rows.map((r) => (r.incomingAsk && answers[r.id] ? answerOne(r, answers[r.id].kind, answers[r.id].from ?? null, byId) : r)) };
}

/* ───────────── Possíveis duplicados (mesma data e valor) ───────────── */
export const dupRows = (d: ImportDraft): DraftRow[] => d.rows.filter((r) => r.included && r.dupAsk);
/** Sugestão: igual a uma transação já registada = duplicada; iguais só dentro do ficheiro = não. */
export const dupSuggestion = (r: DraftRow): boolean => !!r.dupAsk?.txId;
/** true = é duplicada (a linha fica ignorada); false = não é (segue para validação). */
export function answerDups(d: ImportDraft, answers: Record<string, boolean>): ImportDraft {
  return {
    ...d,
    rows: d.rows.map((r) => {
      if (!(r.id in answers) || !r.dupAsk) return r;
      const next = { ...r, included: answers[r.id] ? false : r.included };
      delete next.dupAsk;
      return next;
    }),
  };
}
/** Outras linhas por validar do mesmo comerciante e sentido (para "validar também as semelhantes"). */
export const similarToValidate = (d: ImportDraft, row: DraftRow): DraftRow[] =>
  d.rows.filter((r) => r.id !== row.id && r.included && !r.isFee && !r.dupAsk && !r.pairSuggestion && r.merchant === row.merchant && Math.sign(r.amount) === Math.sign(row.amount));
/** Dá às linhas o tipo e a categoria da linha validada. */
export function copyClassification(d: ImportDraft, ids: string[], row: DraftRow): ImportDraft {
  const typed = setType(d, ids, row.type);
  return usesCategory(row.type) && row.categoryId ? setCategory(typed, ids, row.categoryId) : typed;
}

/* ───────────── Transferências entre contas (sugestões de par) ───────────── */

export const pairSuggestions = (d: ImportDraft): DraftRow[] => d.rows.filter((r) => r.included && r.pairSuggestion && !r.pairWith);

/** Confirma: as linhas passam a transferências ligadas à outra ponta (que muda também ao validar). */
export function acceptPairs(d: ImportDraft, ids: string[]): ImportDraft {
  const set = new Set(ids);
  return {
    ...d,
    rows: d.rows.map((r) => {
      if (!set.has(r.id) || !r.pairSuggestion) return r;
      const next: DraftRow = {
        ...r,
        type: 'transfer',
        typeForced: false,
        typeTouched: true,
        categoryId: null,
        counterAccountId: r.pairSuggestion.accountId,
        pairWith: r.pairSuggestion.txId,
        confidence: 1,
        level: 'high',
        reason: { key: 'reason.paired' },
      };
      delete next.incomingAsk;
      delete next.fileCategory;
      return next;
    }),
  };
}

/** Recusa as sugestões (a linha fica como estava). */
export function dismissPairs(d: ImportDraft, ids: string[]): ImportDraft {
  const set = new Set(ids);
  return {
    ...d,
    rows: d.rows.map((r) => {
      if (!set.has(r.id) || !r.pairSuggestion) return r;
      const next = { ...r };
      delete next.pairSuggestion;
      return next;
    }),
  };
}
