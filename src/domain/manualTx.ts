import type { NewTransaction } from '../data/repository';
import type { Transaction } from '../data/types';
import { convertToBase, type FxQuote } from './fx';

export interface ManualInput {
  amountAbs: number;
  currency: string;
  date: string;
  categoryId: string | null;
  description: string;
}

/** Despesa manual: o formulário recebe valor positivo, o sinal negativo é aplicado aqui. */
export function makeManualTransaction(i: ManualInput, q: FxQuote): NewTransaction {
  return {
    date: i.date,
    amount: -i.amountAbs,
    currency: i.currency,
    amountBase: -convertToBase(i.amountAbs, q.rate),
    fxRate: q.rate,
    fxRateDate: q.rateDate,
    fxPending: q.pending,
    type: 'expense',
    categoryId: i.categoryId,
    description: i.description.trim(),
    merchant: null,
    source: 'manual',
    importBatchId: null,
    importHash: null,
    classification: null,
  };
}

/** Campos a atualizar ao editar. Mantém o sinal original (reembolsos e entradas continuam positivos). */
export function makeEditPatch(orig: Transaction, i: ManualInput, q: FxQuote): Partial<Transaction> {
  const sign = orig.amount > 0 ? 1 : -1;
  const patch: Partial<Transaction> = {
    date: i.date,
    amount: sign * i.amountAbs,
    currency: i.currency,
    amountBase: sign * convertToBase(i.amountAbs, q.rate),
    fxRate: q.rate,
    fxRateDate: q.rateDate,
    fxPending: q.pending,
    categoryId: i.categoryId,
    description: i.description.trim(),
  };
  if (orig.classification && i.categoryId !== orig.categoryId) {
    patch.classification = { ...orig.classification, userCorrected: true };
  }
  return patch;
}
