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
  /** Conta (null = sem conta). Ao editar, ausente = não muda. */
  accountId?: string | null;
  /** Parte do utilizador (0 a 1). O montante escrito é o total. Ausente = 1 (novo) ou não muda (editar). */
  share?: number;
  /** A outra conta (transferências) ou a corretora (investimentos). */
  counterAccountId?: string | null;
}

/** Sinal do montante para um tipo: despesas, investimentos e transferências (saídas) negativos, receitas positivas. */
const signFor = (type: TxType) => (type === 'income' ? 1 : -1);

/** Transação manual: o formulário recebe valor positivo, o sinal é aplicado aqui (pelo tipo). */
export function makeManualTransaction(i: ManualInput, q: FxQuote): NewTransaction {
  const type = i.type ?? 'expense';
  const sign = signFor(type);
  return {
    accountId: i.accountId ?? null,
    share: i.share ?? 1,
    ...(!usesCategory(type) && i.counterAccountId ? { counterAccountId: i.counterAccountId } : {}),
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
    ...(i.accountId !== undefined ? { accountId: i.accountId } : {}),
    ...(i.share !== undefined ? { share: i.share } : {}),
    ...(i.counterAccountId !== undefined ? { counterAccountId: usesCategory(i.type ?? orig.type) ? null : i.counterAccountId } : {}),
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

/**
 * Mudar só o tipo (mudança em lote): acerta o sinal como no formulário. Devolve null se o tipo já é esse.
 * Despesa = saída, receita = entrada; transferência e investimento mantêm o sentido e ficam sem categoria.
 */
export function retypePatch(tx: Transaction, type: TxType): Partial<Transaction> | null {
  if (tx.type === type) return null;
  const sign = usesCategory(type) ? signFor(type) : tx.amount >= 0 ? 1 : -1;
  return {
    type,
    amount: sign * Math.abs(tx.amount),
    amountBase: sign * Math.abs(tx.amountBase),
    categoryId: usesCategory(type) ? tx.categoryId : null,
    classification: tx.classification ? { ...tx.classification, userCorrected: true } : tx.classification,
  };
}
