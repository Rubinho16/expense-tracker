import { describe, expect, it } from 'vitest';
import type { Category, Transaction, TxType } from '../src/data/types';
import {
  bucketEnd, buckets, canStepForward, change, chartRange, chartStep, cumulative, defaultPeriod, effectiveRange, expensesByCategory, inRange, monthRange,
  OPEN_START, periodBounds, previousRange, shiftMonth, stepPeriod, totals,
} from '../src/domain/analysis';

let n = 0;
const tx = (type: TxType, amountBase: number, o: Partial<Transaction> = {}): Transaction => ({
  id: `t${++n}`, date: '2026-12-10', amount: amountBase, currency: 'EUR', amountBase, fxRate: 1, fxRateDate: '2026-12-10', fxPending: false,
  type, categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null,
  createdAt: '', updatedAt: '', ...o,
});
const cat = (id: string, parentId: string | null = null): Category => ({ id, name: id, parentId, icon: '', color: '', order: 0, createdAt: '', updatedAt: '' });

describe('totais', () => {
  it('a parte do utilizador, reembolsos a abater, investimentos à parte, transferências fora', () => {
    const r = totals([
      tx('expense', -400, { share: 0.5 }), // conta de casal: conta 200
      tx('expense', -50),
      tx('expense', 20), // reembolso
      tx('income', 1500),
      tx('investment', -300),
      tx('investment', 100), // resgate
      tx('transfer', -500),
    ]);
    expect(r).toEqual({ expense: 230, income: 1500, balance: 1270, invested: 200, contributed: 300, withdrawn: 100 });
  });
});

describe('despesas por categoria', () => {
  const cats = [cat('casa'), cat('renda', 'casa'), cat('luz', 'casa'), cat('lazer'), cat('saude')];
  it('subcategorias somam na principal; sem categoria à parte; ordenado; zeros fora', () => {
    const r = expensesByCategory([
      tx('expense', -700, { categoryId: 'renda' }),
      tx('expense', -60, { categoryId: 'luz' }),
      tx('expense', -40, { categoryId: 'casa' }),
      tx('expense', -30, { categoryId: 'lazer' }),
      tx('expense', -15),
      tx('expense', -10, { categoryId: 'saude' }),
      tx('expense', 10, { categoryId: 'saude' }), // reembolso total: fica a 0
      tx('income', 900, { categoryId: 'lazer' }), // receitas não entram
    ], cats);
    expect(r.map((c) => [c.id, c.total])).toEqual([['casa', 800], ['lazer', 30], [null, 15]]);
    expect(r[0].children).toEqual([{ id: 'renda', total: 700 }, { id: 'luz', total: 60 }, { id: 'casa', total: 40 }]);
    expect(r[1].children).toEqual([]); // só a própria principal: sem detalhe
  });
});

describe('meses', () => {
  it('shiftMonth e monthRange', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-11', 3)).toBe('2027-02');
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});

describe('período e período anterior', () => {
  const today = '2026-12-26';
  it('effectiveRange: nunca para lá de hoje; datas válidas; Tudo = null', () => {
    expect(effectiveRange({ from: '2026-12-01', to: '2026-12-31' }, today)).toEqual({ from: '2026-12-01', to: '2026-12-26' });
    expect(effectiveRange({ from: '2026-11-01', to: '2026-11-31' }, today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(effectiveRange({ from: '', to: '2026-06-30' }, today)).toEqual({ from: OPEN_START, to: '2026-06-30' });
    expect(effectiveRange(null, today)).toBeNull();
    expect(effectiveRange({ from: '2027-01-05', to: '2027-01-10' }, today)).toEqual({ from: '2027-01-05', to: '2027-01-10' });
  });
  it('previousRange: mês até hoje, mês inteiro, ano até hoje, dias', () => {
    expect(previousRange({ from: '2026-12-01', to: '2026-12-26' })).toEqual({ from: '2026-11-01', to: '2026-11-26' });
    expect(previousRange({ from: '2026-11-01', to: '2026-11-30' })).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(previousRange({ from: '2026-03-01', to: '2026-03-31' })).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousRange({ from: '2026-01-01', to: '2026-12-26' })).toEqual({ from: '2025-01-01', to: '2025-12-26' });
    expect(previousRange({ from: '2026-11-27', to: '2026-12-26' })).toEqual({ from: '2026-10-28', to: '2026-11-26' });
  });
  it('inRange e change', () => {
    expect(inRange({ date: '2026-12-26' }, { from: '2026-12-01', to: '2026-12-26' })).toBe(true);
    expect(inRange({ date: '2026-12-27' }, { from: '2026-12-01', to: '2026-12-26' })).toBe(false);
    expect(inRange({ date: '1999-01-01' }, null)).toBe(true);
    expect(change(110, 100)).toBe(10);
    expect(change(-50, -100)).toBe(50);
    expect(change(10, 0)).toBeNull();
  });
});

describe('período da Análise (ano, mês, datas)', () => {
  const today = '2026-12-27';
  const p = defaultPeriod(today);
  it('por omissão: o mês de hoje', () => {
    expect(p).toEqual({ kind: 'month', year: 2026, month: '2026-12', from: '', to: '', step: 'day' });
    expect(effectiveRange(periodBounds(p), today)).toEqual({ from: '2026-12-01', to: '2026-12-27' });
  });
  it('limites de ano, mês e datas', () => {
    expect(periodBounds({ ...p, kind: 'year', year: 2025 })).toEqual({ from: '2025-01-01', to: '2025-12-31' });
    expect(periodBounds({ ...p, month: '2026-02' })).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodBounds({ ...p, kind: 'custom', from: '2026-03-05', to: '' })).toEqual({ from: '2026-03-05', to: '' });
    expect(periodBounds({ ...p, kind: 'custom' })).toBeNull();
  });
  it('setas: o mês muda de ano; não se avança para lá de hoje', () => {
    const jan = stepPeriod({ ...p, month: '2026-01' }, -1);
    expect([jan.month, jan.year]).toEqual(['2025-12', 2025]);
    expect(stepPeriod({ ...p, kind: 'year' }, -1).year).toBe(2025);
    expect(canStepForward(p, today)).toBe(false);
    expect(canStepForward(jan, today)).toBe(true);
    expect(canStepForward({ ...p, kind: 'year', year: 2025 }, today)).toBe(true);
    expect(canStepForward({ ...p, kind: 'custom' }, today)).toBe(false);
  });
  it('comparação: ano a decorrer com o ano anterior até ao mesmo dia', () => {
    const r = effectiveRange(periodBounds({ ...p, kind: 'year' }), today)!;
    expect(previousRange(r)).toEqual({ from: '2025-01-01', to: '2025-12-27' });
  });
});

describe('evolução: pontos do gráfico', () => {
  const today = '2026-12-27';
  const p = defaultPeriod(today);
  it('Ano: 12 meses', () => {
    const y = { ...p, kind: 'year' as const };
    expect(chartStep(y)).toBe('month');
    const b = buckets([tx('expense', -10, { date: '2026-03-05' }), tx('income', 100, { date: '2026-03-20' })], chartRange(y, today, null), 'month', today);
    expect(b.length).toBe(12);
    expect(b[2]).toMatchObject({ key: '2026-03', expense: 10, income: 100, balance: 90, future: false });
    expect([bucketEnd(b[1], 'month'), bucketEnd({ key: '2026-12-05' }, 'day')]).toEqual(['2026-02-28', '2026-12-05']);
  });
  it('Mês: um ponto por dia; depois de hoje são futuros; acumulado', () => {
    expect(chartStep(p)).toBe('day');
    const b = buckets([tx('expense', -10, { date: '2026-12-01' }), tx('expense', -5, { date: '2026-12-03' })], chartRange(p, today, null), 'day', today);
    expect(b.length).toBe(31);
    expect([b[26].future, b[27].future]).toEqual([false, true]);
    expect(cumulative(b.map((x) => x.expense)).slice(0, 4)).toEqual([10, 10, 15, 15]);
  });
  it('Datas: dias ou meses; sem data inicial começa na primeira transação', () => {
    const c = { ...p, kind: 'custom' as const, from: '', to: '2026-02-10', step: 'month' as const };
    expect(chartStep(c)).toBe('month');
    const r = chartRange(c, today, '2025-11-15');
    expect(r).toEqual({ from: '2025-11-15', to: '2026-02-10' });
    expect(buckets([], r, 'month', today).map((x) => x.key)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(chartRange({ ...c, to: '' }, today, null)).toEqual({ from: today, to: today });
  });
});

describe('período Tudo', () => {
  const today = '2026-12-27';
  const all = { ...defaultPeriod(today), kind: 'all' as const };
  it('sem limites nem comparação; gráfico em meses desde a primeira transação; sem setas', () => {
    expect(effectiveRange(periodBounds(all), today)).toBeNull();
    expect(chartStep(all)).toBe('month');
    expect(chartRange(all, today, '2025-10-03')).toEqual({ from: '2025-10-03', to: today });
    expect(canStepForward(all, today)).toBe(false);
    expect(stepPeriod(all, -1)).toEqual(all);
  });
});
