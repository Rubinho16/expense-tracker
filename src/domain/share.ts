/** Parte do utilizador numa transação (contas partilhadas). Funções puras. */
import { usesCategory, type Transaction } from '../data/types';
import { round2 } from './money';

type WithShare = Pick<Transaction, 'share'> & Partial<Pick<Transaction, 'type'>>;

/**
 * Parte do utilizador, de 0 a 1. Ausente = 1.
 * Só se aplica a despesas e receitas: transferências e investimentos contam pelo montante inteiro
 * (uma contribuição de 500 € para a conta partilhada continua a ser 500 €).
 */
export const shareOf = (t: WithShare): number => {
  if (t.type && !usesCategory(t.type)) return 1;
  return typeof t.share === 'number' && t.share >= 0 && t.share <= 1 ? t.share : 1;
};

/** Montante que conta para o utilizador, na moeda original. */
export const myAmount = (t: WithShare & Pick<Transaction, 'amount'>): number => round2(t.amount * shareOf(t));

/** Montante que conta para o utilizador, em EUR. É o valor a somar nos relatórios. */
export const myBase = (t: WithShare & Pick<Transaction, 'amountBase'>): number => round2(t.amountBase * shareOf(t));

/** 0.5 -> "50%" */
export const sharePct = (share: number): string => `${Math.round(share * 1000) / 10}%`.replace('.', ',');
