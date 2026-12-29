/**
 * Integridade dos dados: apagar importações, contas e transações não deixa ligações partidas,
 * e o restauro "Substituir" não perde definições.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDbForTests } from '../src/data/db';
import {
  addTransaction, createAccount, deleteAccount, deleteBatch, deleteTransactions, getSettings, getTransaction, linkTransfers, listAccounts,
  reorderAccounts, restoreBatch, undoAccountDeletion, updateSettings, type NewTransaction,
} from '../src/data/repository';
import { setClock } from '../src/domain/clock';
import { collectBackupData, restoreBackup } from '../src/export/backup';

const T0 = new Date(2026, 10, 25, 12);
const T1 = new Date(2026, 10, 26, 12);

beforeEach(() => {
  resetDbForTests(`integrity-${Math.random()}`);
  setClock(T0);
});

const tx = (o: Partial<NewTransaction>): NewTransaction => ({
  date: '2026-11-20', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '2026-11-20', fxPending: false, type: 'expense',
  categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
});

/** Duas contas e uma transferência ligada entre elas (a primeira ponta pode vir de uma importação). */
async function linkedPair(o: Partial<NewTransaction> = {}) {
  const p = await createAccount({ name: 'Pessoal' });
  const c = await createAccount({ name: 'Casal' });
  const a = await addTransaction(tx({ accountId: p.id, amount: -500, amountBase: -500, ...o }));
  const b = await addTransaction(tx({ accountId: c.id, amount: 500, amountBase: 500 }));
  await linkTransfers([[a.id, b.id]]);
  return { p, c, a, b };
}

describe('apagar não deixa transferências ligadas a nada', () => {
  it('apagar uma importação desliga a outra ponta; desfazer volta a ligar', async () => {
    const { a, b } = await linkedPair({ source: 'csv', importBatchId: 'lote', importHash: 'h1' });
    const removed = await deleteBatch('lote');
    expect(removed.transactions.map((t) => t.id)).toEqual([a.id]);
    expect((await getTransaction(b.id))?.transferPairId).toBeNull();

    await restoreBatch(removed);
    const a2 = await getTransaction(a.id);
    const b2 = await getTransaction(b.id);
    expect(a2?.transferPairId).toBeTruthy();
    expect(b2?.transferPairId).toBe(a2?.transferPairId);
  });

  it('apagar uma conta com as transações desliga a outra ponta e limpa a "outra conta"; desfazer repõe', async () => {
    const { p, a, b } = await linkedPair();
    const del = await deleteAccount(p.id, { deleteTransactions: true });
    expect(await getTransaction(a.id)).toBeUndefined();
    expect(await getTransaction(b.id)).toMatchObject({ transferPairId: null, counterAccountId: null });

    await undoAccountDeletion(del);
    const a2 = await getTransaction(a.id);
    const b2 = await getTransaction(b.id);
    expect(b2?.counterAccountId).toBe(p.id);
    expect(a2?.transferPairId).toBeTruthy();
    expect(b2?.transferPairId).toBe(a2?.transferPairId);
  });

  it('apagar transações atualiza o updatedAt da outra ponta desligada', async () => {
    const { a, b } = await linkedPair();
    setClock(T1);
    await deleteTransactions([a.id]);
    expect(await getTransaction(b.id)).toMatchObject({ transferPairId: null, updatedAt: T1.toISOString() });
  });
});

describe('apagar uma conta e a "outra conta" das transações', () => {
  it('mover as transações: quem apontava para a conta apagada passa a apontar para a de destino', async () => {
    const p = await createAccount({ name: 'P' });
    const c = await createAccount({ name: 'C' });
    const d = await createAccount({ name: 'D' });
    const fromC = await addTransaction(tx({ accountId: c.id, type: 'transfer', counterAccountId: p.id }));
    const fromD = await addTransaction(tx({ accountId: d.id, type: 'transfer', counterAccountId: p.id }));
    const inP = await addTransaction(tx({ accountId: p.id, type: 'transfer', counterAccountId: d.id }));

    const del = await deleteAccount(p.id, { moveTo: d.id });
    expect((await getTransaction(fromC.id))?.counterAccountId).toBe(d.id);
    expect((await getTransaction(fromD.id))?.counterAccountId).toBeNull(); // seria a própria conta
    expect(await getTransaction(inP.id)).toMatchObject({ accountId: d.id, counterAccountId: null }); // idem

    await undoAccountDeletion(del);
    expect((await getTransaction(fromC.id))?.counterAccountId).toBe(p.id);
    expect((await getTransaction(fromD.id))?.counterAccountId).toBe(p.id);
    expect(await getTransaction(inP.id)).toMatchObject({ accountId: p.id, counterAccountId: d.id });
  });

  it('mover para "sem conta": quem apontava para a conta apagada fica sem outra conta', async () => {
    const p = await createAccount({ name: 'P' });
    const c = await createAccount({ name: 'C' });
    const fromC = await addTransaction(tx({ accountId: c.id, type: 'investment', counterAccountId: p.id }));
    await deleteAccount(p.id, { moveTo: null });
    expect((await getTransaction(fromC.id))?.counterAccountId).toBeNull();
  });
});

describe('outros', () => {
  it('reordenar contas atualiza o updatedAt', async () => {
    const a = await createAccount({ name: 'A' });
    const b = await createAccount({ name: 'B' });
    setClock(T1);
    await reorderAccounts([b.id, a.id]);
    const list = await listAccounts();
    expect(list.map((x) => x.id)).toEqual([b.id, a.id]);
    expect(list.every((x) => x.updatedAt === T1.toISOString())).toBe(true);
  });

  it('restaurar em "Substituir" mantém a última conta usada, o convite das contas escondido e a meta', async () => {
    const p = await createAccount({ name: 'P' });
    await updateSettings({ lastManualAccountId: p.id, accountsIntroDismissed: true, savingsGoals: { '2026': 6000, '2027': 7000 }, savingsGoalOn: true });
    const data = await collectBackupData();
    await updateSettings({ lastManualAccountId: null, accountsIntroDismissed: false, savingsGoals: {}, savingsGoalOn: false });

    await restoreBackup(data, 'replace');
    expect(await getSettings()).toMatchObject({ lastManualAccountId: p.id, accountsIntroDismissed: true, savingsGoals: { '2026': 6000, '2027': 7000 }, savingsGoalOn: true });
  });
});
