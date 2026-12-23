import type { NewTransaction } from '../data/repository';
import { usesCategory, type Transaction, type TxType } from '../data/types';
import { convertToBase, type FxQuote } from './fx';

export interface ManualInput {
  amountAbs: number;
  currency: string;
  date: string;
  categoryId: string | null;
  description: string;
  /** Por defeito, despesa. */
  type?: TxType;
}

/** Sinal do montante para um tipo: despesas, investimentos e transferências (saídas) negativos, receitas positivas. */
const signFor = (type: TxType) => (type === 'income' ? 1 : -1);

/** Transação manual: o formulário recebe valor positivo, o sinal é aplicado aqui (pelo tipo). */
export function makeManualTransaction(i: ManualInput, q: FxQuote): NewTransaction {
  const type = i.type ?? 'expense';
  const sign = signFor(type);
  return {
    date: i.date,
    amount: sign * i.amountAbs,
    currency: i.currency,
    amountBase: sign * convertToBase(i.amountAbs, q.rate),
    fxRate: q.rate,
    fxRateDate: q.rateDate,
    fxPending: q.pending,
    type,
    categoryId: usesCategory(type) ? i.categoryId : null,
    description: i.description.trim(),
    merchant: null,
    source: 'manual',
    importBatchId: null,
    importHash: null,
    classification: null,
  };
}

/**
 * Campos a atualizar ao editar. Se o tipo não muda, mantém o sinal original (reembolsos continuam positivos).
 * Se muda: despesa = negativo, receita = positivo, transferência e investimento = mantêm o sentido.
 */
export function makeEditPatch(orig: Transaction, i: ManualInput, q: FxQuote): Partial<Transaction> {
  const type = i.type ?? orig.type;
  const origSign = orig.amount > 0 ? 1 : -1;
  // Transferências e investimentos mantêm o sentido (saída ou entrada).
  const sign = type === orig.type || !usesCategory(type) ? origSign : signFor(type);
  const patch: Partial<Transaction> = {
    type,
    date: i.date,
    amount: sign * i.amountAbs,
    currency: i.currency,
    amountBase: sign * convertToBase(i.amountAbs, q.rate),
    fxRate: q.rate,
    fxRateDate: q.rateDate,
    fxPending: q.pending,
    categoryId: usesCategory(type) ? i.categoryId : null,
    description: i.description.trim(),
  };
  if (orig.classification && (patch.categoryId !== orig.categoryId || type !== orig.type)) {
    patch.classification = { ...orig.classification, userCorrected: true };
  }
  return patch;
}
