import { describe, expect, it } from 'vitest';
import type { Account, BalanceCheck, FxRate, Transaction } from '../src/data/types';
import { netWorthSeries } from '../src/domain/balance';
import { eurConverter } from '../src/domain/fx';

const acc = (id: string, currency = 'EUR', share = 1): Account => ({
  id, name: id, icon: '', color: '', currency, share, incomingAs: 'income', isInvestment: false, order: 0, createdAt: '', updatedAt: '',
});
const check = (accountId: string, date: string, balance: number): BalanceCheck => ({ id: `${accountId}-${date}`, accountId, date, balance, createdAt: '', updatedAt: '' });
const tx = (accountId: string, date: string, amount: number, currency = 'EUR'): Transaction => ({
  id: `${accountId}-${date}-${amount}`, accountId, date, amount, currency, amountBase: amount, fxRate: 1, fxRateDate: date, fxPending: false,
  type: 'expense', categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null,
  createdAt: '', updatedAt: '',
});
const cache: FxRate[] = [
  { date: '2026-12-01', base: 'EUR', rates: { HUF: 390 } },
  { date: '2026-12-10', base: 'EUR', rates: { HUF: 400, USD: 1.1 } },
];

describe('eurConverter', () => {
  it('usa a taxa mais recente de cada moeda; EUR fica igual; moeda sem taxa = null', () => {
    const toEur = eurConverter(cache);
    expect([toEur(400, 'HUF'), toEur(12.5, 'EUR'), toEur(1, 'GBP')]).toEqual([1, 12.5, null]);
  });
});

describe('património', () => {
  const dates = ['2026-12-01', '2026-12-10', '2026-12-20', null];
  const toEur = eurConverter(cache);
  it('recua e avança a partir do último saldo conferido; parte do utilizador; outras moedas em EUR', () => {
    const r = netWorthSeries(
      dates,
      [acc('p'), acc('h', 'HUF', 0.5), acc('sem')],
      [check('p', '2026-11-01', 500), check('p', '2026-12-10', 1000), check('h', '2026-12-01', 40000)],
      [tx('p', '2026-12-05', -100), tx('p', '2026-12-15', 50), tx('p', '2026-12-25', -999), tx('p', '2026-12-08', -20, 'USD')],
      toEur,
    );
    // p: conferido 500 (1 nov) no dia 1; conferido 1000 no dia 10; +50 no dia 20. h: 40 000 HUF × 50% = 50 €
    expect(r.values).toEqual([550, 1050, 1100, null]);
    expect(r.missing.map((a) => a.id)).toEqual(['sem']);
  });
  it('sem nenhuma conta conferida: sem valores', () => {
    const r = netWorthSeries(dates, [acc('a')], [], [], toEur);
    expect(r.values).toEqual([null, null, null, null]);
    expect(r.missing.length).toBe(1);
  });
});

describe('património: investimentos não contam duas vezes', () => {
  it('o que sai da conta pessoal para a corretora entra na corretora', () => {
    const inv = { ...tx('p', '2026-07-20', -500), type: 'investment' as const, counterAccountId: 'b' };
    const r = netWorthSeries(
      ['2026-06-30', '2026-12-26'],
      [acc('p'), { ...acc('b'), isInvestment: true }],
      [check('p', '2026-06-01', 1500), check('b', '2026-06-01', 0)],
      [inv],
      eurConverter([]),
    );
    // junho: pessoal 1500 + corretora 0; depois de investir: pessoal 1000 + corretora 500
    expect(r.values).toEqual([1500, 1500]);
  });
});

describe('património: ponto zero', () => {
  it('antes do primeiro saldo conferido não há valores; cada conferência volta a acertar', () => {
    const r = netWorthSeries(
      ['2026-11-15', '2026-12-01', '2026-12-08', '2026-12-20'],
      [acc('p')],
      [check('p', '2026-12-01', 1000), check('p', '2026-12-10', 950)],
      [tx('p', '2026-12-05', -100), tx('p', '2026-12-15', -20)],
      eurConverter([]),
    );
    // 8 dez: 1000 − 100; 20 dez: conferido 950 (não 900) − 20
    expect(r.values).toEqual([null, 1000, 900, 930]);
  });
});
