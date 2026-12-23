/**
 * Transferências entre contas do utilizador: as duas pontas têm montantes opostos, a mesma moeda,
 * contas diferentes e datas a ±2 dias. Funções puras.
 */
import type { Account, Transaction } from '../data/types';

export const PAIR_MAX_DAYS = 2;
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const amountKey = (currency: string, amount: number) => `${currency}|${Math.abs(amount).toFixed(2)}`;

/** Contas que entram no emparelhamento: com conta definida e que não são corretoras (os investimentos têm uma só ponta). */
export function pairableAccountIds(accounts: Account[]): Set<string> {
  return new Set(accounts.filter((a) => !a.isInvestment).map((a) => a.id));
}

export interface PairCandidate {
  a: Transaction;
  b: Transaction;
  days: number;
}

/** Pares por ligar entre as transações existentes. Cada transação entra em no máximo um par (os mais próximos primeiro). */
export function findPairCandidates(txs: Transaction[], accounts: Account[]): PairCandidate[] {
  const ok = pairableAccountIds(accounts);
  const pool = txs.filter((t) => t.accountId && ok.has(t.accountId) && !t.transferPairId && t.type !== 'investment' && t.amount !== 0);
  const byKey = new Map<string, Transaction[]>();
  for (const t of pool) {
    const k = amountKey(t.currency, t.amount);
    const list = byKey.get(k);
    if (list) list.push(t);
    else byKey.set(k, [t]);
  }
  const all: PairCandidate[] = [];
  for (const list of byKey.values()) {
    const outs = list.filter((t) => t.amount < 0);
    const ins = list.filter((t) => t.amount > 0);
    for (const a of outs) for (const b of ins) {
      if (a.accountId === b.accountId) continue;
      const days = dayDiff(a.date, b.date);
      if (days <= PAIR_MAX_DAYS) all.push({ a, b, days });
    }
  }
  all.sort((x, y) => x.days - y.days || x.a.date.localeCompare(y.a.date));
  const used = new Set<string>();
  const out: PairCandidate[] = [];
  for (const c of all) {
    if (used.has(c.a.id) || used.has(c.b.id)) continue;
    used.add(c.a.id);
    used.add(c.b.id);
    out.push(c);
  }
  return out;
}

/** Para uma linha a importar numa conta: a transação noutra conta que parece a outra ponta (ou null). */
export function findPartner(
  row: { amount: number; currency: string; date: string },
  accountId: string,
  candidates: Transaction[],
  taken: Set<string>,
): Transaction | null {
  let best: Transaction | null = null;
  let bestDays = Infinity;
  for (const t of candidates) {
    if (taken.has(t.id) || t.accountId === accountId || t.currency !== row.currency) continue;
    if (Math.abs(t.amount + row.amount) > 0.005 || Math.sign(t.amount) === Math.sign(row.amount)) continue;
    const days = dayDiff(t.date, row.date);
    if (days <= PAIR_MAX_DAYS && days < bestDays) {
      best = t;
      bestDays = days;
    }
  }
  return best;
}
