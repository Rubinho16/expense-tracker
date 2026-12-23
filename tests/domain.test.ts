import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAmount, formatMoney } from '../src/domain/money';
import { maxAllowedDate, validateManual } from '../src/domain/validation';
import { searchCurrencies, CURRENCIES } from '../src/domain/currencies';
import { getQuote, resolvePendingFx, setFxFetcher, prefetchLatest } from '../src/domain/fx';
import { makeManualTransaction, makeEditPatch } from '../src/domain/manualTx';
import { resetDbForTests } from '../src/data/db';
import { addTransaction, getTransaction } from '../src/data/repository';
import { setClock, todayIso, addDays } from '../src/domain/clock';

describe('parseAmount', () => {
  it.each([
    ['12,50', 12.5],
    ['12.50', 12.5],
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['  7 ', 7],
    ['0,99', 0.99],
    ['.5', 0.5],
    ['12,', 12],
  ])('%s -> %s', (input, expected) => expect(parseAmount(input)).toBe(expected));

  it.each(['', 'abc', '1,2,x', '-5', ',', '1e5'])('rejeita "%s"', (input) => expect(parseAmount(input)).toBeNull());
});

describe('formatMoney', () => {
  it('formata em pt-PT', () => expect(formatMoney(-12.5, 'EUR', 'pt-PT')).toMatch(/12,50/));
});

describe('validateManual', () => {
  const base = { amount: 10, date: '2026-11-20', categoryId: 'c', today: '2026-11-20' };
  it('aceita um caso válido', () => expect(validateManual(base)).toEqual([]));
  it('montante > 0', () => {
    expect(validateManual({ ...base, amount: 0 })).toEqual(['amount']);
    expect(validateManual({ ...base, amount: null })).toEqual(['amount']);
  });
  it('categoria obrigatória', () => expect(validateManual({ ...base, categoryId: null })).toEqual(['category']));
  it('data no máximo 1 ano no futuro', () => {
    expect(maxAllowedDate('2026-11-20')).toBe('2027-11-20');
    expect(validateManual({ ...base, date: '2027-11-20' })).toEqual([]);
    expect(validateManual({ ...base, date: '2027-11-21' })).toEqual(['dateRange']);
    expect(validateManual({ ...base, date: '2026-13-40' })).toEqual(['dateInvalid']);
  });
});

describe('moedas', () => {
  it('EUR e HUF existem; pesquisa por código', () => {
    expect(CURRENCIES).toContain('HUF');
    expect(searchCurrencies('huf', 'pt-PT')).toContain('HUF');
  });
});

describe('câmbio', () => {
  let n = 0;
  const calls: string[] = [];
  beforeEach(() => {
    resetDbForTests(`fx-${++n}`);
    calls.length = 0;
    setClock(new Date(2026, 10, 20, 12)); // 20/11/2026
    setFxFetcher(null);
  });

  const okFetcher = (rate: number) => async (url: string) => {
    calls.push(url);
    return { date: '2026-11-17', rates: { HUF: rate, USD: 1.1 } };
  };

  it('EUR não precisa de rede', async () => {
    setFxFetcher(async () => {
      throw new Error('não devia chamar');
    });
    expect(await getQuote('EUR', '2026-11-17')).toEqual({ rate: 1, rateDate: '2026-11-17', pending: false });
  });

  it('HUF: usa a taxa do BCE da data, guarda em cache e não repete o pedido', async () => {
    setFxFetcher(okFetcher(390));
    const q = await getQuote('HUF', '2026-11-17');
    expect(q).toEqual({ rate: 390, rateDate: '2026-11-17', pending: false });
    expect(calls[0]).toContain('/2026-11-17?base=EUR');
    await getQuote('HUF', '2026-11-17');
    expect(calls.length).toBe(1);
  });

  it('data de hoje ou futura usa "latest"', async () => {
    setFxFetcher(okFetcher(390));
    await getQuote('HUF', '2027-01-01');
    expect(calls[0]).toContain('/latest');
  });

  it('offline sem cache: pendente, taxa 0; com cache: usa a mais próxima e fica pendente', async () => {
    setFxFetcher(async () => {
      throw new Error('offline');
    });
    expect(await getQuote('HUF', '2026-11-17')).toMatchObject({ rate: 0, pending: true });

    setFxFetcher(okFetcher(400));
    await getQuote('HUF', '2026-11-10'); // enche a cache
    setFxFetcher(async () => {
      throw new Error('offline');
    });
    const q = await getQuote('HUF', '2026-11-18');
    expect(q).toMatchObject({ rate: 400, pending: true });
  });

  it('transação HUF offline fica fxPending e é corrigida quando a rede volta', async () => {
    setFxFetcher(async () => {
      throw new Error('offline');
    });
    const quote = await getQuote('HUF', '2026-11-17');
    const tx = await addTransaction(
      makeManualTransaction({ amountAbs: 8450, currency: 'HUF', date: '2026-11-17', categoryId: 'c', description: 'Lidl' }, quote),
    );
    expect(tx).toMatchObject({ amount: -8450, fxPending: true });

    setFxFetcher(okFetcher(390));
    expect(await resolvePendingFx()).toBe(1);
    const fixed = (await getTransaction(tx.id))!;
    expect(fixed).toMatchObject({ fxPending: false, fxRate: 390, fxRateDate: '2026-11-17', amountBase: -21.67 });
    expect(await resolvePendingFx()).toBe(0);
  });

  it('prefetchLatest só pede uma vez por dia', async () => {
    setFxFetcher(okFetcher(390));
    await prefetchLatest();
    await prefetchLatest();
    expect(calls.length).toBe(1);
  });
});

describe('transação manual', () => {
  it('aplica sinal negativo e EUR sem conversão', () => {
    const tx = makeManualTransaction(
      { amountAbs: 12.5, currency: 'EUR', date: '2026-11-20', categoryId: 'c', description: ' café ' },
      { rate: 1, rateDate: '2026-11-20', pending: false },
    );
    expect(tx).toMatchObject({ amount: -12.5, amountBase: -12.5, type: 'expense', source: 'manual', description: 'café' });
  });

  it('edição mantém o sinal positivo de reembolsos e marca correção de categoria', () => {
    const orig = {
      amount: 12.99,
      categoryId: 'a',
      classification: { confidence: 0.9, level: 'high' as const, reason: 'x', userCorrected: false },
    } as never;
    const p = makeEditPatch(orig, { amountAbs: 10, currency: 'EUR', date: '2026-11-20', categoryId: 'b', description: '' }, { rate: 1, rateDate: '2026-11-20', pending: false });
    expect(p.amount).toBe(10);
    expect(p.classification?.userCorrected).toBe(true);
  });
});

describe('relógio', () => {
  it('addDays e todayIso usam data local', () => {
    setClock(new Date(2026, 10, 1, 0, 30));
    expect(todayIso()).toBe('2026-11-01');
    expect(addDays(todayIso(), -1)).toBe('2026-10-31');
    setClock(null);
    vi.useRealTimers();
  });
});

describe('tipo das transações manuais', () => {
  const q = { rate: 1, rateDate: '2026-11-20', pending: false };
  const base = { amountAbs: 50, currency: 'EUR', date: '2026-11-20', categoryId: 'c', description: 'x' };
  it('criar: despesa negativa, receita positiva, transferência negativa sem categoria', () => {
    expect(makeManualTransaction(base, q)).toMatchObject({ type: 'expense', amount: -50 });
    expect(makeManualTransaction({ ...base, type: 'income' }, q)).toMatchObject({ type: 'income', amount: 50, amountBase: 50, categoryId: 'c' });
    expect(makeManualTransaction({ ...base, type: 'transfer' }, q)).toMatchObject({ type: 'transfer', amount: -50, categoryId: null });
  });
  it('editar: mudar o tipo acerta o sinal; sem mudar mantém (reembolsos)', () => {
    const tx = (o: object) => ({ amount: -50, type: 'expense', categoryId: 'c', classification: null, ...o }) as never;
    expect(makeEditPatch(tx({}), { ...base, type: 'income' }, q)).toMatchObject({ type: 'income', amount: 50, amountBase: 50 });
    expect(makeEditPatch(tx({ amount: 1500, type: 'income' }), { ...base, amountAbs: 1500, type: 'expense' }, q)).toMatchObject({ type: 'expense', amount: -1500 });
    expect(makeEditPatch(tx({ amount: 12.99 }), { ...base, amountAbs: 12.99, type: 'expense' }, q)).toMatchObject({ amount: 12.99 }); // reembolso
    expect(makeEditPatch(tx({ amount: 300, type: 'income' }), { ...base, amountAbs: 300, type: 'transfer' }, q)).toMatchObject({ type: 'transfer', amount: 300, categoryId: null });
    const corrected = makeEditPatch(tx({ amount: 30, type: 'income', classification: { confidence: 1, level: 'high', reason: 'x', userCorrected: false } }), { ...base, amountAbs: 30, type: 'expense' }, q);
    expect(corrected.classification?.userCorrected).toBe(true);
  });
});

describe('investimento (registo manual)', () => {
  const q = { rate: 1, rateDate: '2026-11-20', pending: false };
  const base = { amountAbs: 300, currency: 'EUR', date: '2026-11-20', categoryId: 'c', description: 'ETF' };
  it('criar: contribuição negativa e sem categoria; editar para investimento mantém o sentido', () => {
    expect(makeManualTransaction({ ...base, type: 'investment' }, q)).toMatchObject({ type: 'investment', amount: -300, categoryId: null });
    const income = { amount: 80, type: 'income', categoryId: null, classification: null } as never;
    expect(makeEditPatch(income, { ...base, amountAbs: 80, type: 'investment' }, q)).toMatchObject({ type: 'investment', amount: 80, categoryId: null });
  });
});
