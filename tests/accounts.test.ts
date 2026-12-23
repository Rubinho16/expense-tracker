import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { db, resetDbForTests } from '../src/data/db';
import {
  accountUsageCounts, addTransaction, createAccount, deleteAccount, listAccounts, listProfiles, listTransactions, reorderAccounts,
  setTransactionsAccount, undoAccountDeletion, updateAccount, type NewTransaction,
} from '../src/data/repository';
import type { DraftRow } from '../src/data/types';
import { setClock } from '../src/domain/clock';
import { setFxFetcher } from '../src/domain/fx';
import { sha256HexBytes } from '../src/domain/hash';
import { makeManualTransaction } from '../src/domain/manualTx';
import { BACKUP_APP_NAME, collectBackupData, countsOf, readBackup, restoreBackup } from '../src/export/backup';
import { commitRows } from '../src/import/accept';
import { decodeCsv, REVOLUT_PROFILE } from '../src/import/csv';
import { buildDraft } from '../src/import/draft';
import { answerDups, dupRows, setCategory, needsCategory } from '../src/import/draftOps';
import { createCategory } from '../src/data/repository';

const fixture = decodeCsv(new Uint8Array(readFileSync('fixtures/revolut-exemplo-testes.csv'))).text.replace(/\r\n/g, '\n');
const reason = (r: DraftRow) => r.reason.key;

beforeEach(() => {
  resetDbForTests(`acc-${Math.random()}`);
  setClock(new Date(2026, 10, 25, 12));
  setFxFetcher(async () => ({ date: '2026-11-17', rates: { HUF: 390 } }));
});

const tx = (o: Partial<NewTransaction>): NewTransaction => ({
  date: '2026-11-20', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '2026-11-20', fxPending: false, type: 'expense',
  categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
});

/** Importa o ficheiro de testes inteiro (classificando o que falta) para uma conta. */
async function importInto(accountId: string | null) {
  const raw = await buildDraft({ fileName: 'r.csv', text: fixture, profile: REVOLUT_PROFILE, accountId, language: 'pt-PT' });
  const d = answerDups(raw, Object.fromEntries(dupRows(raw).map((r) => [r.id, false])));
  const cat = (await createCategory({ name: `C${Math.random()}` })).id;
  const ready = setCategory(d, d.rows.filter(needsCategory).map((r) => r.id), cat);
  return { draft: d, res: await commitRows(ready, ready.rows.map((r) => r.id), reason) };
}

describe('contas (repositório)', () => {
  it('a app não cria contas sozinha; criar, editar, ordenar; nomes únicos', async () => {
    expect(await listAccounts()).toEqual([]);
    const a = await createAccount({ name: 'Dia a dia' });
    const b = await createAccount({ name: 'Partilhada', icon: '👫', currency: 'EUR' });
    expect(a).toMatchObject({ icon: '🏦', currency: 'EUR', share: 1, incomingAs: 'income', isInvestment: false, order: 0 });
    await expect(createAccount({ name: ' dia A DIA ' })).rejects.toMatchObject({ code: 'DUPLICATE_NAME' });
    await expect(createAccount({ name: '  ' })).rejects.toMatchObject({ code: 'EMPTY_NAME' });
    await updateAccount(a.id, { name: 'Pessoal' });
    await reorderAccounts([b.id, a.id]);
    expect((await listAccounts()).map((x) => x.name)).toEqual(['Partilhada', 'Pessoal']);
  });

  it('atribuir transações a uma conta; contagens por conta (null = sem conta)', async () => {
    const a = await createAccount({ name: 'A' });
    const t1 = await addTransaction(tx({}));
    await addTransaction(tx({}));
    const before = await setTransactionsAccount([t1.id], a.id);
    expect(before.length).toBe(1);
    expect(await setTransactionsAccount([t1.id], a.id)).toEqual([]); // já está
    const counts = await accountUsageCounts();
    expect([counts.get(a.id), counts.get(null)]).toEqual([1, 1]);
    expect((await listTransactions({ accountIds: [a.id] })).length).toBe(1);
    expect((await listTransactions({ accountIds: [null] })).length).toBe(1);
  });

  it('apagar uma conta: mover as transações (ou para "sem conta") e desfazer', async () => {
    const a = await createAccount({ name: 'A' });
    const b = await createAccount({ name: 'B' });
    await addTransaction(tx({ accountId: a.id }));
    await addTransaction(tx({ accountId: a.id }));
    await expect(deleteAccount(a.id, { moveTo: a.id })).rejects.toMatchObject({ code: 'INVALID_TARGET' });
    const del = await deleteAccount(a.id, { moveTo: b.id });
    expect((await listTransactions()).every((t) => t.accountId === b.id)).toBe(true);
    await undoAccountDeletion(del);
    expect((await listTransactions()).every((t) => t.accountId === a.id)).toBe(true);
    await deleteAccount(a.id, { moveTo: null });
    expect((await listTransactions()).every((t) => t.accountId === null)).toBe(true);
  });

  it('apagar uma conta e as transações dela; desfazer repõe tudo', async () => {
    const a = await createAccount({ name: 'A' });
    await addTransaction(tx({ accountId: a.id }));
    await addTransaction(tx({}));
    const del = await deleteAccount(a.id, { deleteTransactions: true });
    expect((await listTransactions()).length).toBe(1);
    expect(await listAccounts()).toEqual([]);
    await undoAccountDeletion(del);
    expect((await listTransactions()).length).toBe(2);
    expect((await listAccounts()).length).toBe(1);
  });

  it('registo manual guarda a conta', () => {
    const t = makeManualTransaction({ amountAbs: 5, currency: 'EUR', date: '2026-11-20', categoryId: 'c', description: '', accountId: 'acc' }, { rate: 1, rateDate: '', pending: false });
    expect(t.accountId).toBe('acc');
  });
});

describe('importar para uma conta', () => {
  it('as transações ficam na conta; o formato lembra a conta; duplicados só dentro da mesma conta', async () => {
    const a = await createAccount({ name: 'A' });
    const b = await createAccount({ name: 'B' });
    const { res } = await importInto(a.id);
    expect(res.imported).toBe(15);
    expect((await listTransactions()).every((t) => t.accountId === a.id)).toBe(true);
    expect((await db.batches.toArray())[0].accountId).toBe(a.id);
    expect((await listProfiles()).find((p) => p.id === 'revolut')?.lastAccountId).toBe(a.id);

    // mesma conta: tudo duplicado
    const again = await buildDraft({ fileName: 'r.csv', text: fixture, profile: REVOLUT_PROFILE, accountId: a.id, language: 'pt-PT' });
    expect(again.rows.filter((r) => r.origin !== 'ignored').every((r) => r.origin === 'duplicate')).toBe(true);
    expect(again.otherAccountMatches).toBeUndefined();

    // outra conta: não é duplicado, mas avisa que o ficheiro parece ser da conta A
    const other = await buildDraft({ fileName: 'r.csv', text: fixture, profile: REVOLUT_PROFILE, accountId: b.id, language: 'pt-PT' });
    expect(other.rows.filter((r) => r.origin === 'duplicate').length).toBe(0);
    expect(other.otherAccountMatches?.[0]).toMatchObject({ accountId: a.id, count: 14 });
  });

  it('as mesmas linhas podem existir em duas contas (validar na B não é bloqueado pela A)', async () => {
    const a = await createAccount({ name: 'A' });
    const b = await createAccount({ name: 'B' });
    await importInto(a.id);
    const { res } = await importInto(b.id);
    expect(res.imported).toBe(15);
    expect((await listTransactions({ accountIds: [b.id] })).length).toBe(15);
  });

  it('sem contas criadas, importa como antes (sem conta)', async () => {
    const { res } = await importInto(null);
    expect(res.imported).toBe(15);
    expect((await listTransactions()).every((t) => (t.accountId ?? null) === null)).toBe(true);
  });
});

describe('backup com contas', () => {
  it('substituir repõe as contas; juntar com uma conta do mesmo nome junta as transações nela', async () => {
    const a = await createAccount({ name: 'Partilhada' });
    await addTransaction(tx({ accountId: a.id, description: 'jantar', importHash: 'h1', source: 'csv' }));
    const backup = await collectBackupData();
    expect(countsOf(backup).accounts).toBe(1);

    resetDbForTests(`acc-r-${Math.random()}`);
    await restoreBackup(backup, 'replace');
    expect((await listAccounts()).map((x) => x.name)).toEqual(['Partilhada']);
    expect((await listTransactions())[0].accountId).toBe(a.id);

    resetDbForTests(`acc-m-${Math.random()}`);
    const local = await createAccount({ name: 'PARTILHADA' });
    const res = await restoreBackup(backup, 'merge');
    expect(res.accounts).toMatchObject({ added: 0, ignored: 1 });
    expect((await listTransactions())[0].accountId).toBe(local.id);
    // juntar outra vez não duplica (o mesmo hash na mesma conta)
    await restoreBackup(backup, 'merge');
    expect((await listTransactions()).length).toBe(1);
  });

  it('um backup da versão 4 (sem contas) é aceite: as transações ficam sem conta', async () => {
    const data = { transactions: [], categories: [], rules: [], descriptionRules: [], profiles: [], batches: [], fxRates: [], settings: null };
    const bytes = strToU8(JSON.stringify(data));
    const counts = { transactions: 0, categories: 0, rules: 0, descriptionRules: 0, profiles: 0, batches: 0, fxRates: 0, settings: 0 };
    const zip = zipSync({
      'backup.json': bytes,
      'manifest.json': strToU8(JSON.stringify({ appName: BACKUP_APP_NAME, schemaVersion: 4, exportedAt: 'x', counts, checksum: await sha256HexBytes(bytes) })),
    });
    expect((await readBackup(zip)).data.accounts).toEqual([]);
  });
});
