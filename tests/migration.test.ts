/** Atualizar a base de dados de um dispositivo: da versão 6 para a 7 (índice em transferPairId). */
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { resetDbForTests } from '../src/data/db';
import { getTransaction, getTransferPartner, listTransactions, unlinkTransfer } from '../src/data/repository';

const tx = (id: string, amount: number, transferPairId: string | null) => ({
  id, accountId: null, date: '2026-11-20', amount, currency: 'EUR', amountBase: amount, fxRate: 1, fxRateDate: '2026-11-20', fxPending: false,
  type: 'transfer', categoryId: null, description: id, merchant: null, source: 'manual', importBatchId: null, importHash: null,
  classification: null, transferPairId, createdAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z',
});

describe('migração v6 -> v7', () => {
  it('os dados mantêm-se e as transferências ligadas encontram-se pelo índice novo', async () => {
    const name = `mig-${Math.random()}`;
    const old = new Dexie(name);
    old.version(6).stores({ transactions: 'id, date, categoryId, type, importHash, importBatchId, source, accountId' });
    await old.open();
    await old.table('transactions').bulkAdd([tx('a', -500, 'par1'), tx('b', 500, 'par1'), tx('c', -10, null)]);
    old.close();

    resetDbForTests(name); // abre com a versão atual: o Dexie acrescenta o índice
    expect((await listTransactions()).map((t) => t.id).sort()).toEqual(['a', 'b', 'c']);
    const a = (await getTransaction('a'))!;
    expect((await getTransferPartner(a))?.id).toBe('b');

    await unlinkTransfer('a');
    expect((await getTransaction('b'))?.transferPairId).toBeNull();
    expect((await getTransaction('c'))?.description).toBe('c');
  });
});
