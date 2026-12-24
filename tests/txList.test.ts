import { describe, expect, it } from 'vitest';
import type { Account, Category, Transaction } from '../src/data/types';
import { accountShort, buildItems, dayTotals, deriveShortName, displayName, personName, rowView, type ViewCtx } from '../src/domain/txList';
import { normalizeMerchant } from '../src/domain/merchant';
import { activeFilterCount, EMPTY_FILTERS, periodRange } from '../src/ui/txFilters';

const tx = (o: Partial<Transaction>): Transaction => ({
  id: 'x', date: '2026-12-22', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '2026-12-22', fxPending: false,
  type: 'expense', categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null,
  classification: null, createdAt: '', updatedAt: '', ...o,
}) as Transaction;
const acc = (id: string, name: string, o: Partial<Account> = {}): Account => ({
  id, name, icon: '🏦', color: '#000', currency: 'EUR', share: 1, incomingAs: 'income', isInvestment: false, order: 0, createdAt: '', updatedAt: '', ...o,
});
const cat = (id: string, name: string, icon = '💡'): Category => ({ id, name, icon, color: '#f80', order: 0, parentId: null } as Category);

const accounts = [acc('p', 'Pessoal'), acc('c', 'Revolut (conta casal)'), acc('a', 'Activo', { shortName: 'ATV' })];
const accById = new Map(accounts.map((a) => [a.id, a]));
const catById = new Map([cat('u', 'Utilities')].map((c) => [c.id, c]));
const ctx = (hideAccount = false): ViewCtx => ({ accById, catById, lang: 'pt-PT', hideAccount });

describe('nome curto das contas', () => {
  it('deriva do nome sem prefixo nem parênteses; o que o utilizador escreve tem prioridade', () => {
    expect(deriveShortName('Revolut (conta casal)')).toBe('Conta casal');
    expect(deriveShortName('Pessoal')).toBe('Pessoal');
    expect(deriveShortName('dia a dia')).toBe('dia a dia');
    expect(accountShort(accounts[1])).toBe('Conta casal');
    expect(accountShort(accounts[2])).toBe('ATV');
  });
});

describe('nome a mostrar', () => {
  const csv = (description: string, o: Partial<Transaction> = {}) => tx({ description, merchant: normalizeMerchant(description), source: 'csv', ...o });
  it('comerciante normalizado, com a escrita original (acentos) da descrição', () => {
    expect(displayName(csv('Lidl 4521 Budapest'))).toBe('Lidl');
    expect(displayName(csv('Padaria Pão Quente 12'))).toBe('Padaria Pão Quente');
    expect(displayName(csv('Iberdrola Clientes, S.a.u'))).toBe('Iberdrola Clientes');
    expect(displayName(csv('MERCADONA SA'))).toBe('Mercadona');
  });
  it('manuais, renomeadas e comissões ficam como estão', () => {
    expect(displayName(tx({ description: 'Jantar com a Ana' }))).toBe('Jantar com a Ana');
    expect(displayName(csv('Supermercado Mercadona', { originalDescription: 'MERCADONA SA' }))).toBe('Supermercado Mercadona');
    expect(displayName(csv('Comissão: Lidl', { merchant: 'COMISSAO' }))).toBe('Comissão: Lidl');
  });
  it('transferências para pessoas: nome e inicial do apelido', () => {
    expect(personName({ description: 'Transfer to LAURA EVE SMITH', type: 'transfer' })).toBe('Laura E.');
    expect(personName({ description: 'To LAURA EVE…', type: 'transfer' })).toBe('Laura E.');
    expect(personName({ description: 'Transfer from Rúben', type: 'income' })).toBe('Rúben');
    expect(personName({ description: 'To Go Cafe', type: 'expense' })).toBeNull();
    expect(personName({ description: 'Mercadona', type: 'transfer' })).toBeNull();
    expect(displayName(csv('Transfer to LAURA EVE SMITH', { type: 'transfer' }))).toBe('Laura E.');
  });
});

describe('transferências numa só linha', () => {
  const out = tx({ id: 'o', accountId: 'p', amount: -1100, amountBase: -1100, type: 'transfer', transferPairId: 'k', counterAccountId: 'c', description: 'Para casal' });
  const inn = tx({ id: 'i', accountId: 'c', amount: 1100, amountBase: 1100, type: 'transfer', transferPairId: 'k', counterAccountId: 'p', description: 'De pessoal', date: '2026-12-23' });
  const other = tx({ id: 'e', accountId: 'p', amount: -5, amountBase: -5 });
  const all = [inn, out, other];

  it('as duas pontas à vista: uma só linha, na perna de saída', () => {
    const items = buildItems(all, all);
    expect(items.map((i) => [i.tx.id, i.merged])).toEqual([['o', true], ['e', false]]);
    const v = rowView(items[0], ctx());
    expect(v).toMatchObject({ kind: 'transfer', icon: '⇄', neutral: true, title: 'Pessoal → Conta casal', tone: 'muted', subMain: 'Transferência entre as tuas contas' });
    expect(v.amount).toContain('1100,00');
    expect(v.amount).not.toMatch(/[+-]/);
  });
  it('só uma conta à vista: aparece só a perna dessa conta, com sinal e a cinzento', () => {
    const casal = buildItems([inn], all)[0];
    expect(casal.merged).toBe(false);
    expect(rowView(casal, ctx(true))).toMatchObject({ title: '← Pessoal', tone: 'muted', subAcc: '' });
    expect(rowView(casal, ctx(true)).amount).toMatch(/^\+/);
    const pessoal = buildItems([out], all)[0];
    expect(rowView(pessoal, ctx(true))).toMatchObject({ title: '→ Conta casal', tone: 'muted' });
    expect(rowView(pessoal, ctx(true)).amount).toMatch(/^-/);
  });
  it('transferência não ligada: mantém o nome, ícone ⇄ e cinzento', () => {
    const lone = tx({ id: 'l', accountId: 'p', amount: -50, type: 'transfer', description: 'Para a mãe' });
    const v = rowView(buildItems([lone], [lone])[0], ctx());
    expect(v).toMatchObject({ icon: '⇄', title: 'Para a mãe', tone: 'muted', subMain: 'Transferência', subAcc: 'Pessoal' });
  });
});

describe('totais por dia', () => {
  it('só despesas (reembolsos abatem); receitas, transferências e investimentos não contam', () => {
    const day = (o: Partial<Transaction>) => tx({ date: '2026-12-22', ...o });
    const totals = dayTotals([
      day({ amount: -8.87, amountBase: -8.87 }),
      day({ amount: -3, amountBase: -3 }),
      day({ type: 'transfer', amount: -1100, amountBase: -1100 }),
      day({ type: 'income', amount: 50, amountBase: 50 }),
      day({ type: 'investment', amount: -200, amountBase: -200 }),
      tx({ date: '2026-12-21', type: 'income', amount: 2781.93, amountBase: 2781.93 }),
      tx({ date: '2026-12-20', amount: -10, amountBase: -10 }),
      tx({ date: '2026-12-20', amount: 4, amountBase: 4 }),
    ]);
    expect(totals.get('2026-12-22')).toBe(-11.87);
    expect(totals.has('2026-12-21')).toBe(false);
    expect(totals.get('2026-12-20')).toBe(-6);
  });
  it('conta a parte do utilizador nas contas partilhadas', () => {
    expect(dayTotals([tx({ amount: -40, amountBase: -40, share: 0.5 })]).get('2026-12-22')).toBe(-20);
  });
});

describe('linha de uma despesa ou receita', () => {
  it('despesa: sinal menos, cor normal, categoria · conta curta', () => {
    const v = rowView({ tx: tx({ amount: -25.35, amountBase: -25.35, categoryId: 'u', accountId: 'c', description: 'Iberdrola' }), merged: false }, ctx());
    expect(v).toMatchObject({ kind: 'expense', icon: '💡', neutral: false, title: 'Iberdrola', subMain: 'Utilities', subAcc: 'Conta casal', tone: 'normal' });
    expect(v.amount).toMatch(/^-25,35/);
  });
  it('receitas e reembolsos: + e verde', () => {
    const income = rowView({ tx: tx({ type: 'income', amount: 2781.93, categoryId: 'u' }), merged: false }, ctx());
    expect(income).toMatchObject({ kind: 'income', tone: 'pos' });
    expect(income.amount).toMatch(/^\+2/);
    expect(rowView({ tx: tx({ type: 'expense', amount: 12, categoryId: 'u' }), merged: false }, ctx()).tone).toBe('pos');
  });
  it('investimento: 📈 e cinzento', () => {
    expect(rowView({ tx: tx({ type: 'investment', amount: -200, description: 'ETF' }), merged: false }, ctx())).toMatchObject({ kind: 'investment', icon: '📈', neutral: true, tone: 'muted', title: 'ETF' });
  });
  it('sem categoria: "Sem categoria" a cinzento; com filtro de uma conta, a conta esconde-se', () => {
    const t0 = tx({ accountId: 'p', description: 'Algo' });
    expect(rowView({ tx: t0, merged: false }, ctx())).toMatchObject({ subMain: 'Sem categoria', subMissing: true, subAcc: 'Pessoal' });
    expect(rowView({ tx: t0, merged: false }, ctx(true)).subAcc).toBe('');
  });
});

describe('filtros', () => {
  it('períodos', () => {
    expect(periodRange({ ...EMPTY_FILTERS }, '2026-12-22')).toBeNull();
    expect(periodRange({ ...EMPTY_FILTERS, period: 'month' }, '2026-12-22')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodRange({ ...EMPTY_FILTERS, period: 'lastMonth' }, '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(periodRange({ ...EMPTY_FILTERS, period: 'days30' }, '2026-12-30')).toEqual({ from: '2026-12-01', to: '2026-12-30' });
    expect(periodRange({ ...EMPTY_FILTERS, period: 'custom', from: '', to: '' }, '2026-12-22')).toBeNull();
    expect(periodRange({ ...EMPTY_FILTERS, period: 'custom', from: '2026-11-01', to: '' }, '2026-12-22')).toEqual({ from: '2026-11-01', to: '' });
  });
  it('contagem de filtros ativos', () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTERS, cats: ['a', 'b'], types: ['expense'], period: 'year' })).toBe(4);
    expect(activeFilterCount({ ...EMPTY_FILTERS, query: 'lidl' })).toBe(0);
  });
});
