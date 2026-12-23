import { beforeEach, describe, expect, it } from 'vitest';
import { resetDbForTests, db } from '../src/data/db';
import {
  addTransaction,
  createCategory,
  deleteCategory,
  deleteTransaction,
  deleteTransactions,
  getTransaction,
  replaceRules,
  restoreTransactions,
  setTransactionsCategory,
  setTransactionsType,
  getSettings,
  listCategories,
  listTransactions,
  reorderCategories,
  updateCategory,
  updateSettings,
  updateTransaction,
  RepoError,
  type NewTransaction,
} from '../src/data/repository';

let n = 0;
beforeEach(async () => {
  resetDbForTests(`test-${++n}`);
});

const tx = (over: Partial<NewTransaction> = {}): NewTransaction => ({
  date: '2026-11-20',
  amount: -10,
  currency: 'EUR',
  amountBase: -10,
  fxRate: 1,
  fxRateDate: '2026-11-20',
  fxPending: false,
  type: 'expense',
  categoryId: null,
  description: 'x',
  merchant: null,
  source: 'manual',
  importBatchId: null,
  importHash: null,
  classification: null,
  ...over,
});

describe('categorias', () => {
  it('cria, renomeia e mantém ordem', async () => {
    const a = await createCategory({ name: 'Casa' });
    const b = await createCategory({ name: 'Lazer' });
    expect((await listCategories()).map((c) => c.name)).toEqual(['Casa', 'Lazer']);
    await updateCategory(a.id, { name: 'Habitação', icon: '🏠' });
    expect((await listCategories())[0]).toMatchObject({ name: 'Habitação', icon: '🏠' });
    await reorderCategories([b.id, a.id]);
    expect((await listCategories()).map((c) => c.name)).toEqual(['Lazer', 'Habitação']);
  });

  it('nomes únicos sem distinguir maiúsculas', async () => {
    await createCategory({ name: 'Casa' });
    await expect(createCategory({ name: ' casa ' })).rejects.toMatchObject({ code: 'DUPLICATE_NAME' });
    await expect(createCategory({ name: '  ' })).rejects.toMatchObject({ code: 'EMPTY_NAME' });
    const b = await createCategory({ name: 'Lazer' });
    await expect(updateCategory(b.id, { name: 'CASA' })).rejects.toBeInstanceOf(RepoError);
    // renomear para o próprio nome (outro caso) é permitido
    await expect(updateCategory(b.id, { name: 'LAZER' })).resolves.toMatchObject({ name: 'LAZER' });
  });

  it('apagar realoca transações e regras para a categoria escolhida', async () => {
    const a = await createCategory({ name: 'A' });
    const b = await createCategory({ name: 'B' });
    await addTransaction(tx({ categoryId: a.id }));
    await addTransaction(tx({ categoryId: a.id }));
    await db.rules.add({ id: 'r1', merchant: 'LIDL', categoryId: a.id, type: 'expense', confirmations: 3, corrections: 0, lastUsedAt: '', updatedAt: '' });
    const res = await deleteCategory(a.id, b.id);
    expect(res.movedTransactions).toBe(2);
    expect((await listTransactions({ categoryIds: [b.id] })).length).toBe(2);
    expect((await db.rules.get('r1'))?.categoryId).toBe(b.id);
    expect(await db.categories.get(a.id)).toBeUndefined();
    expect((await listCategories())[0].order).toBe(0);
  });

  it('apagar para "sem categoria" remove regras e deixa transações sem categoria', async () => {
    const a = await createCategory({ name: 'A' });
    await addTransaction(tx({ categoryId: a.id }));
    await db.rules.add({ id: 'r1', merchant: 'LIDL', categoryId: a.id, type: 'expense', confirmations: 1, corrections: 0, lastUsedAt: '', updatedAt: '' });
    await deleteCategory(a.id, null);
    expect((await listTransactions())[0].categoryId).toBeNull();
    expect(await db.rules.count()).toBe(0);
  });

  it('rejeita destino inválido sem alterar nada', async () => {
    const a = await createCategory({ name: 'A' });
    await addTransaction(tx({ categoryId: a.id }));
    await expect(deleteCategory(a.id, 'nao-existe')).rejects.toMatchObject({ code: 'INVALID_TARGET' });
    await expect(deleteCategory(a.id, a.id)).rejects.toMatchObject({ code: 'INVALID_TARGET' });
    expect(await db.categories.count()).toBe(1);
    expect((await listTransactions())[0].categoryId).toBe(a.id);
  });
});

describe('transações', () => {
  it('CRUD básico', async () => {
    const t = await addTransaction(tx({ description: 'café' }));
    expect(t.id).toBeTruthy();
    const u = await updateTransaction(t.id, { description: 'café grande' });
    expect(u.description).toBe('café grande');
    expect(u.createdAt).toBe(t.createdAt);
    await deleteTransaction(t.id);
    expect(await listTransactions()).toEqual([]);
  });

  it('listTransactions filtra por datas, categoria e tipo; ordena do mais recente', async () => {
    const c = await createCategory({ name: 'C' });
    await addTransaction(tx({ date: '2026-10-31', categoryId: c.id }));
    await addTransaction(tx({ date: '2026-11-05', type: 'transfer', amount: 500, amountBase: 500 }));
    await addTransaction(tx({ date: '2026-11-20' }));
    expect((await listTransactions()).map((t) => t.date)).toEqual(['2026-11-20', '2026-11-05', '2026-10-31']);
    expect((await listTransactions({ from: '2026-11-01' })).length).toBe(2);
    expect((await listTransactions({ from: '2026-11-01', to: '2026-11-05' })).length).toBe(1);
    expect((await listTransactions({ type: 'transfer' })).length).toBe(1);
    expect((await listTransactions({ categoryIds: [c.id] })).length).toBe(1);
    expect((await listTransactions({ categoryIds: [null] })).length).toBe(2);
  });
});

describe('definições', () => {
  it('cria por defeito e atualiza', async () => {
    const s = await getSettings();
    expect(s).toMatchObject({ language: 'pt-PT', baseCurrency: 'EUR', backupReminderEnabled: true, onboardingDone: false });
    await updateSettings({ language: 'en' });
    expect((await getSettings()).language).toBe('en');
  });
});

describe('operações em lote', () => {
  it('setTransactionsCategory muda várias, devolve as anteriores (só as que mudaram) e marca a correção', async () => {
    const a = await createCategory({ name: 'A' });
    const b = await createCategory({ name: 'B' });
    const t1 = await addTransaction(tx({ categoryId: a.id, classification: { confidence: 0.9, level: 'high', reason: 'x', userCorrected: false } }));
    const t2 = await addTransaction(tx({ categoryId: b.id }));
    const t3 = await addTransaction(tx({ categoryId: null }));
    const before = await setTransactionsCategory([t1.id, t2.id, t3.id], b.id);
    expect(before.map((t) => t.id).sort()).toEqual([t1.id, t3.id].sort());
    expect(await getTransaction(t1.id)).toMatchObject({ categoryId: b.id, classification: { userCorrected: true } });
    expect((await getTransaction(t3.id))?.categoryId).toBe(b.id);
    await restoreTransactions(before);
    expect((await getTransaction(t1.id))?.categoryId).toBe(a.id);
    expect((await getTransaction(t3.id))?.categoryId).toBeNull();
  });

  it('deleteTransactions apaga várias e restoreTransactions repõe-nas', async () => {
    const x = await addTransaction(tx({ description: 'x' }));
    const y = await addTransaction(tx({ description: 'y' }));
    await addTransaction(tx({ description: 'z' }));
    await deleteTransactions([x.id, y.id]);
    expect((await listTransactions()).map((t) => t.description)).toEqual(['z']);
    await restoreTransactions([x, y]);
    expect((await listTransactions()).length).toBe(3);
  });

  it('replaceRules substitui o conjunto de regras', async () => {
    const r = (id: string, merchant: string) => ({ id, merchant, categoryId: null, type: 'expense' as const, confirmations: 1, corrections: 0, lastUsedAt: '', updatedAt: '' });
    await db.rules.bulkPut([r('1', 'A'), r('2', 'B')]);
    await replaceRules([r('3', 'C')]);
    expect((await db.rules.toArray()).map((x) => x.merchant)).toEqual(['C']);
  });
});

describe('mudar o tipo em lote', () => {
  it('acerta o sinal, tira a categoria a transferências/investimentos e devolve só as que mudaram', async () => {
    const c = await createCategory({ name: 'C' });
    const exp = await addTransaction(tx({ amount: -30, amountBase: -30, categoryId: c.id }));
    const inc = await addTransaction(tx({ amount: 1500, amountBase: 1500, type: 'income', categoryId: c.id }));
    const already = await addTransaction(tx({ amount: 20, amountBase: 20, type: 'income' }));

    let before = await setTransactionsType([exp.id, inc.id, already.id], 'income');
    expect(before.map((t) => t.id).sort()).toEqual([exp.id]);
    expect(await getTransaction(exp.id)).toMatchObject({ type: 'income', amount: 30, amountBase: 30, categoryId: c.id });

    before = await setTransactionsType([exp.id, inc.id], 'investment');
    expect(await getTransaction(inc.id)).toMatchObject({ type: 'investment', amount: 1500, categoryId: null }); // mantém o sentido
    before = await setTransactionsType([inc.id], 'expense');
    expect(await getTransaction(inc.id)).toMatchObject({ type: 'expense', amount: -1500 });

    await restoreTransactions(before);
    expect(await getTransaction(inc.id)).toMatchObject({ type: 'investment', amount: 1500 });
  });
});
