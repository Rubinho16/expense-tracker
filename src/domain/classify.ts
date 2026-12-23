/**
 * Motor de classificação local e explicável: regras aprendidas + semelhança de texto.
 * Função pura. Os valores iniciais da secção 5.3 da especificação ficam em CLASSIFY_CONFIG.
 */
import type { CategoryRule, ConfidenceLevel, DraftReason, TxType } from '../data/types';
import { similarity } from './merchant';

export const CLASSIFY_CONFIG = {
  /** Regra exata confirmada >= 3 vezes e nunca corrigida. */
  exactStrong: 0.95,
  /** Regra exata confirmada 1-2 vezes. */
  exactWeak: 0.85,
  /** Regra exata mas já houve correções. */
  exactCorrected: 0.6,
  /** Semelhança mínima e intervalo de confiança do "parecido com". */
  similarMin: 0.8,
  similarLow: 0.65,
  similarHigh: 0.8,
  /** Tipo vindo do CSV (Topup, Exchange). */
  typeOnly: 0.9,
  /** Comerciante novo. */
  unknown: 0.2,
  high: 0.85,
  medium: 0.6,
} as const;

export function levelOf(confidence: number): ConfidenceLevel {
  if (confidence >= CLASSIFY_CONFIG.high) return 'high';
  if (confidence >= CLASSIFY_CONFIG.medium) return 'medium';
  return 'low';
}

export interface TypeHint {
  type: TxType;
  /** true se o tipo vem do CSV e não pode ser alterado por regras (Topup, Exchange). */
  forced: boolean;
  /** false se o `Type` do CSV não é conhecido. */
  known: boolean;
  /** Valor original, para mostrar no motivo. */
  raw: string | null;
}

const key = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, '');

/** Interpreta o `Type` do CSV (sem distinguir maiúsculas) e o sinal do montante. */
export function typeHint(typeRaw: string | null, amount: number, transferTypes: string[], hasTypeColumn: boolean): TypeHint {
  const bySign: TxType = amount < 0 ? 'expense' : 'income';
  if (!hasTypeColumn || !typeRaw || !typeRaw.trim()) return { type: bySign, forced: false, known: true, raw: typeRaw };
  const k = key(typeRaw);
  if (transferTypes.map(key).includes(k)) return { type: 'transfer', forced: true, known: true, raw: typeRaw };
  switch (k) {
    case 'cardpayment':
    case 'cardrefund':
      return { type: 'expense', forced: false, known: true, raw: typeRaw };
    case 'transfer':
      return { type: bySign, forced: false, known: true, raw: typeRaw };
    default:
      return { type: bySign, forced: false, known: false, raw: typeRaw };
  }
}

export interface ClassifyResult {
  type: TxType;
  typeForced: boolean;
  categoryId: string | null;
  confidence: number;
  level: ConfidenceLevel;
  reason: DraftReason;
}

/** Uma regra só impõe o tipo se for compatível com o sinal do montante. */
function ruleTypeFits(ruleType: TxType, amount: number): boolean {
  if (ruleType === 'transfer' || ruleType === 'investment') return true;
  if (ruleType === 'income') return amount > 0;
  return true; // expense: também serve para reembolsos (+)
}

export function classify(input: { merchant: string; amount: number; hint: TypeHint }, rules: CategoryRule[]): ClassifyResult {
  const { merchant, amount, hint } = input;
  const C = CLASSIFY_CONFIG;
  const pick = (rule: CategoryRule | undefined): TxType => (rule && !hint.forced && ruleTypeFits(rule.type, amount) ? rule.type : hint.type);

  // 1. Tipo imposto pelo CSV (Topup, Exchange): transferência, sem categoria.
  if (hint.forced) {
    return {
      type: 'transfer', typeForced: true, categoryId: null, confidence: C.typeOnly, level: levelOf(C.typeOnly),
      reason: { key: 'reason.typeOnly', params: { type: hint.raw ?? '' } },
    };
  }

  // 2. Regra exata.
  const exact = rules.find((r) => r.merchant === merchant);
  if (exact) {
    const confidence = exact.corrections > 0 ? C.exactCorrected : exact.confirmations >= 3 ? C.exactStrong : C.exactWeak;
    return {
      type: pick(exact), typeForced: false, categoryId: exact.categoryId, confidence, level: levelOf(confidence),
      reason:
        exact.corrections > 0
          ? { key: 'reason.ruleCorrected', params: { merchant }, categoryId: exact.categoryId }
          : { key: 'reason.rule', params: { merchant, n: exact.confirmations }, categoryId: exact.categoryId },
    };
  }

  // 3. Tipo do CSV desconhecido e sem regra: o utilizador decide.
  if (!hint.known) {
    return {
      type: hint.type, typeForced: false, categoryId: null, confidence: C.unknown, level: 'low',
      reason: { key: 'reason.unknownType', params: { type: hint.raw ?? '' } },
    };
  }

  // 4. Parecido com um comerciante conhecido.
  let best: { rule: CategoryRule; sim: number } | null = null;
  for (const r of rules) {
    const sim = similarity(merchant, r.merchant);
    if (sim >= C.similarMin && (!best || sim > best.sim)) best = { rule: r, sim };
  }
  if (best) {
    const confidence = C.similarLow + ((best.sim - C.similarMin) / (1 - C.similarMin)) * (C.similarHigh - C.similarLow);
    return {
      type: pick(best.rule), typeForced: false, categoryId: best.rule.categoryId, confidence, level: levelOf(confidence),
      reason: { key: 'reason.similar', params: { other: best.rule.merchant }, categoryId: best.rule.categoryId },
    };
  }

  // 5. Comerciante novo.
  return {
    type: hint.type, typeForced: false, categoryId: null, confidence: C.unknown, level: 'low',
    reason: { key: 'reason.new', params: { merchant } },
  };
}
