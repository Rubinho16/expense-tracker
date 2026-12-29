import { describe, expect, it } from 'vitest';
import type { Category, Transaction, TxType } from '../src/data/types';
import { goalsOf, goalStatus, habits, historyMonths, suggestGoal } from '../src/domain/goal';

let n = 0;
const tx = (type: TxType, amountBase: number, date: string, categoryId: string | null = null): Transaction => ({
  id: `g${++n}`, date, amount: amountBase, currency: 'EUR', amountBase, fxRate: 1, fxRateDate: date, fxPending: false, type, categoryId,
  description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, createdAt: '', updatedAt: '',
});
const cat = (id: string): Category => ({ id, name: id, parentId: null, icon: '', color: '', order: 0, createdAt: '', updatedAt: '' });
const cats = [cat('rest'), cat('casa')];

/** Junho a novembro: 2000 de receita, 1500 de despesas (100 em restaurantes): poupa 500/mês. */
const history = ['06', '07', '08', '09', '10', '11'].flatMap((m) => [
  tx('income', 2000, `2026-${m}-25`),
  tx('expense', -1400, `2026-${m}-05`, 'casa'),
  tx('expense', -100, `2026-${m}-15`, 'rest'),
]);

describe('o teu normal', () => {
  it('meses completos antes do mês atual, desde a primeira transação', () => {
    expect(historyMonths(history, '2026-12')).toEqual(['2026-11', '2026-10', '2026-09', '2026-08', '2026-07', '2026-06']);
    expect(historyMonths(history, '2026-08')).toEqual(['2026-07', '2026-06']);
  });
  it('mediana da poupança e das categorias; com menos de 3 meses não há normal', () => {
    const h = habits(history, cats, '2026-12');
    expect(h.saving).toBe(500);
    expect(h.byCategory.get('rest')).toBe(100);
    expect(habits(history, cats, '2026-08').saving).toBeNull();
  });
  it('a mediana ignora um mês fora do comum', () => {
    const odd = [...history, tx('expense', -3000, '2026-08-10', 'casa')];
    expect(habits(odd, cats, '2026-12').saving).toBe(500);
  });
  it('meta sugerida: 5% acima do normal, às centenas', () => {
    expect(suggestGoal(habits(history, cats, '2026-12'))).toBe(6300);
    expect(suggestGoal({ saving: null, byCategory: new Map(), months: 0 })).toBeNull();
  });
});

describe('estado da meta', () => {
  const h = habits(history, cats, '2026-12');
  const dec = { from: '2026-12-01', to: '2026-12-31' };
  const base = { annual: 6000, kind: 'month' as const, bounds: dec, categories: cats, habits: h };

  it('mês: previsão = poupado + normal × parte do mês que falta; verde', () => {
    // dia 16: poupou 300 (recebeu 2000, gastou 1700); faltam 15 de 31 dias -> 300 + 500 × 15/31
    const txs = [...history, tx('income', 2000, '2026-12-02'), tx('expense', -1700, '2026-12-03', 'casa')];
    const r = goalStatus({ ...base, today: '2026-12-16', txs });
    expect(r.target).toBe(500);
    expect(r.saved).toBe(300);
    expect(r.forecast).toBeCloseTo(541.94, 1);
    expect(r.signal).toBe('ok');
    expect(r.offender).toBeNull();
  });
  it('vermelho e a categoria que mais afasta da meta', () => {
    const txs = [...history, tx('income', 2000, '2026-12-02'), tx('expense', -1400, '2026-12-03', 'casa'), tx('expense', -600, '2026-12-10', 'rest')];
    const r = goalStatus({ ...base, today: '2026-12-16', txs });
    expect(r.saved).toBe(0);
    expect(r.signal).toBe('bad');
    expect(r.offender?.id).toBe('rest');
  });
  it('à justa: até 10% abaixo; período acabado: previsão = poupado', () => {
    const txs = [...history.filter((t) => !t.date.startsWith('2026-11')), tx('income', 2000, '2026-11-02'), tx('expense', -1540, '2026-11-03', 'casa')];
    const nov = { from: '2026-11-01', to: '2026-11-30' };
    const r = goalStatus({ ...base, bounds: nov, today: '2026-12-27', txs, habits: habits(txs, cats, '2026-11') });
    expect(r.forecast).toBe(r.saved);
    expect(r.signal).toBe('warn');
  });
  it('ano: meta inteira; histórico curto: previsão proporcional aos dias', () => {
    const short = [tx('income', 1000, '2026-12-02')];
    const r = goalStatus({
      ...base, kind: 'year', bounds: { from: '2026-01-01', to: '2026-12-31' }, today: '2026-07-01', txs: short,
      habits: { saving: null, byCategory: new Map(), months: 0 },
    });
    expect(r.target).toBe(6000);
    expect(r.saved).toBe(0);
    expect(r.forecast).toBe(0);
  });
});

describe('metas por ano', () => {
  it('a meta única antiga passa a ser a de 2026; as novas mantêm-se', () => {
    expect(goalsOf({ savingsGoal: 6000 })).toEqual({ '2026': 6000 });
    expect(goalsOf({ savingsGoal: 6000, savingsGoals: { '2026': 6500, '2027': 7000 } })).toEqual({ '2026': 6500, '2027': 7000 });
    expect(goalsOf(null)).toEqual({});
  });
});
