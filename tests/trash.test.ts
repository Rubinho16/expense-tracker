import { beforeEach, describe, expect, it } from 'vitest';
import { resetDbForTests } from '../src/data/db';
import {
  addTransaction, createAccount, getTransaction, linkTransfers, listTransactions, listTrash, restoreFromTrash, trashTransactions, emptyTrash,
  type NewTransaction,
} from '../src/data/repository';
import { setClock } from '../src/domain/clock';
import { collectBackupData, restoreBackup } from '../src/export/backup';

beforeEach(() => {
  resetDbForTests(`trash-${Math.random()}`);
  setClock(new Date(2026, 11, 1, 12));
});

const tx = (o: Partial<NewTransaction> = {}): NewTransaction => ({
  date: '2026-11-20', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '2026-11-20', fxPending: false, type: 'expense',
  categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
});

describe('caixote do lixo', () => {
  it('apagar da lista guarda no caixote; repor volta a pôr na lista', async () => {
    const a = await addTransaction(tx({ description: 'café' }));
    await trashTransactions([a.id]);
    expect(await listTransactions()).toEqual([]);
    const trash = await listTrash();
    expect(trash.map((x) => x.tx.description)).toEqual(['café']);
    await restoreFromTrash([a.id]);
    expect((await listTransactions()).map((t) => t.id)).toEqual([a.id]);
    expect(await listTrash()).toEqual([]);
  });

  it('desfazer volta a ligar as duas pontas de uma transferência', async () => {
    const p = await createAccount({ name: 'P' });
    const c = await createAccount({ name: 'C' });
    const a = await addTransaction(tx({ accountId: p.id, amount: -500, amountBase: -500 }));
    const b = await addTransaction(tx({ accountId: c.id, amount: 500, amountBase: 500 }));
    await linkTransfers([[a.id, b.id]]);
    await trashTransactions([a.id]);
    expect((await getTransaction(b.id))?.transferPairId).toBeNull();
    await restoreFromTrash([a.id]);
    // a outra ponta foi desligada ao apagar: a reposta fica também desligada (sem pares coxos)
    expect((await getTransaction(a.id))?.transferPairId).toBeNull();
  });

  it('passados 60 dias desaparecem; esvaziar apaga tudo', async () => {
    const a = await addTransaction(tx());
    const b = await addTransaction(tx());
    await trashTransactions([a.id]);
    setClock(new Date(2027, 0, 20, 12));
    await trashTransactions([b.id]);
    expect((await listTrash()).map((x) => x.id)).toEqual([b.id, a.id]); // 50 dias: ainda lá
    setClock(new Date(2027, 1, 5, 12));
    expect((await listTrash()).map((x) => x.id)).toEqual([b.id]); // a passou dos 60 dias
    await emptyTrash();
    expect(await listTrash()).toEqual([]);
  });

  it('fica fora do backup; restaurar em "Substituir" esvazia o caixote', async () => {
    const a = await addTransaction(tx());
    await trashTransactions([a.id]);
    const data = await collectBackupData();
    expect(data.transactions).toEqual([]);
    expect('trash' in data).toBe(false);
    await restoreBackup(data, 'replace');
    expect(await listTrash()).toEqual([]);
  });
});
