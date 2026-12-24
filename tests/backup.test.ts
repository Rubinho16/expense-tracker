import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import readExcelFile from 'read-excel-file/node';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { db, resetDbForTests } from '../src/data/db';
import { addTransaction, createCategory, getSettings, listCategories, listTransactions, updateSettings } from '../src/data/repository';
import { SCHEMA_VERSION, type Transaction } from '../src/data/types';
import { sha256HexBytes } from '../src/domain/hash';
import {
  BackupError, buildBackupZip, collectBackupData, countsOf, readBackup, restoreBackup, BACKUP_APP_NAME, type BackupData,
} from '../src/export/backup';
import { buildXlsx, isoToExcelDate, type XlsxLabels } from '../src/export/xlsx';
import { backupReminder } from '../src/export/reminder';
import { backupFileName, canShareFiles, shareOrDownload, xlsxFileName } from '../src/export/share';

const L: XlsxLabels = {
  sheetTransactions: 'Transações', sheetSummary: 'Resumo', sheetCategories: 'Categorias',
  date: 'Data', description: 'Descrição', merchant: 'Comerciante', category: 'Categoria', subcategory: 'Subcategoria', type: 'Tipo', amount: 'Montante',
  currency: 'Moeda', amountEur: 'Montante EUR', rate: 'Taxa', source: 'Origem', account: 'Conta', share: 'Parte', myEur: 'A tua parte (EUR)', counterAccount: 'Outra conta',
  types: { expense: 'Despesa', income: 'Receita', investment: 'Investimento', transfer: 'Transferência' }, sources: { manual: 'Manual', csv: 'CSV' },
  noCategory: 'Sem categoria', expenses: 'Despesas (EUR)', income: 'Receitas (EUR)', investments: 'Investimento (EUR)', investedNet: 'Investido', total: 'Total', note: 'nota',
  catName: 'Nome', catParent: 'Categoria principal', catIcon: 'Ícone', catColor: 'Cor', catOrder: 'Ordem', catCount: 'Transações',
};

let n = 0;
const fresh = () => resetDbForTests(`bk-${++n}-${Math.random()}`);

type TxIn = Partial<Transaction> & Pick<Transaction, 'date' | 'amount'>;
const mk = (o: TxIn): Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'> => ({
  currency: 'EUR', amountBase: o.amount, fxRate: 1, fxRateDate: o.date, fxPending: false, type: 'expense', categoryId: null,
  description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
});

/** Base com dados variados: categorias, despesas, reembolso, receita, transferência, HUF, regra, perfil, lote e taxa em cache. */
async function seed() {
  const casa = await createCategory({ name: 'Casa', icon: '🏠', color: '#3b82f6' });
  const sup = await createCategory({ name: 'Supermercado', icon: '🛒' });
  await addTransaction(mk({ date: '2026-10-31', amount: -30.52, categoryId: sup.id, description: 'Mercadona', merchant: 'MERCADONA', source: 'csv', importHash: 'h1' }));
  await addTransaction(mk({ date: '2026-11-02', amount: -41.01, categoryId: casa.id, description: 'Endesa', merchant: 'ENDESA ENERGIA', source: 'csv', importHash: 'h2' }));
  await addTransaction(mk({ date: '2026-11-14', amount: 12.99, categoryId: sup.id, description: 'Ikea refund', source: 'csv', importHash: 'h3' }));
  await addTransaction(mk({ date: '2026-11-17', amount: -8450, currency: 'HUF', amountBase: -21.67, fxRate: 390, categoryId: sup.id, description: 'Lidl' }));
  await addTransaction(mk({ date: '2026-11-20', amount: 1200, type: 'income', categoryId: null, description: 'Salário' }));
  await addTransaction(mk({ date: '2026-11-05', amount: 500, type: 'transfer', categoryId: null, description: 'Topup' }));
  await db.rules.add({ id: 'r1', merchant: 'MERCADONA', categoryId: sup.id, type: 'expense', confirmations: 4, corrections: 0, lastUsedAt: '2026-11-18T10:00:00.000Z', updatedAt: '2026-11-18T10:00:00.000Z' });
  await db.batches.add({ id: 'b1', fileName: 'revolut.csv', profileId: 'revolut', importedAt: '2026-11-21T10:00:00.000Z', counts: { total: 16, imported: 15, duplicates: 0, ignored: 2, errors: 0 } });
  await db.fxRates.add({ date: '2026-11-17', ecbDate: '2026-11-17', base: 'EUR', rates: { HUF: 390 } });
  await db.descriptionRules.add({ id: 'd1', match: 'Senhorio Exemplo', matchKey: 'SENHORIO EXEMPLO', replacement: 'Renda', createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' });
  await updateSettings({ language: 'en', onboardingDone: true });
  return { casa, sup };
}

describe('Excel (XLSX)', () => {
  beforeEach(fresh);

  it('datas e montantes são datas e números reais; cabeçalho fixo e filtros ativos', async () => {
    await seed();
    const data = await collectBackupData();
    const bytes = await buildXlsx({ transactions: data.transactions, categories: data.categories, labels: L });
    const sheets = await readExcelFile(Buffer.from(bytes) as never);
    expect(sheets.map((s: { sheet: string }) => s.sheet)).toEqual(['Transações', 'Resumo', 'Categorias']);

    const rows = (sheets[0] as { data: unknown[][] }).data;
    expect(rows[0]).toEqual(['Data', 'Descrição', 'Comerciante', 'Categoria', 'Subcategoria', 'Tipo', 'Montante', 'Moeda', 'Montante EUR', 'Taxa', 'Origem', 'Conta', 'Parte', 'A tua parte (EUR)', 'Outra conta']);
    expect(rows.length).toBe(1 + data.transactions.length);
    const first = rows[1];
    expect(first[0]).toBeInstanceOf(Date);
    expect((first[0] as Date).toISOString().slice(0, 10)).toBe('2026-10-31'); // sem deslocação por fuso horário
    expect(typeof first[6]).toBe('number');
    expect(first[6]).toBe(-30.52);
    expect(first[3]).toBe('Supermercado');
    expect(first[5]).toBe('Despesa');
    const hufRow = rows.find((r) => r[7] === 'HUF')!;
    expect(hufRow.slice(6, 10)).toEqual([-8450, 'HUF', -21.67, 390]);
    expect(rows.every((r, i) => i === 0 || typeof r[8] === 'number')).toBe(true);

    const files = unzipSync(bytes);
    const sheet1 = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet1).toContain('<autoFilter');
    expect(sheet1).toContain('state="frozen"');
  });

  it('o total do Resumo coincide com a soma das transações (despesas líquidas de reembolsos, e receitas)', async () => {
    await seed();
    const { transactions, categories } = await collectBackupData();
    const bytes = await buildXlsx({ transactions, categories, labels: L });
    const summary = (await readExcelFile(Buffer.from(bytes) as never))[1] as { data: (string | number | null)[][] };
    const totalRows = summary.data.filter((r) => r[0] === 'Total');
    expect(totalRows.length).toBe(2);
    const sum = (type: string) => transactions.filter((t) => t.type === type).reduce((s, t) => s + t.amountBase, 0);
    const expenses = totalRows[0];
    const income = totalRows[1];
    expect(expenses[expenses.length - 1]).toBeCloseTo(-sum('expense'), 2); // 30,52 + 41,01 + 21,67 - 12,99
    expect(expenses[expenses.length - 1]).toBeCloseTo(80.21, 2);
    expect(income[income.length - 1]).toBeCloseTo(sum('income'), 2);
    // as colunas dos meses (outubro e novembro) somam o total
    const months = summary.data[1].slice(1, -1) as string[];
    expect(months).toEqual(['2026-10', '2026-11']);
    expect((expenses[1] as number) + (expenses[2] as number)).toBeCloseTo(80.21, 2);
  });

  it('o Resumo tem um bloco de investimento (contribuições menos resgates), à parte das despesas', async () => {
    await addTransaction(mk({ date: '2026-11-03', amount: -300, type: 'investment', description: 'ETF' }));
    await addTransaction(mk({ date: '2026-11-20', amount: 50, type: 'investment', description: 'Resgate' }));
    await addTransaction(mk({ date: '2026-11-04', amount: -10, categoryId: (await createCategory({ name: 'X' })).id }));
    const { transactions, categories } = await collectBackupData();
    const summary = (await readExcelFile(Buffer.from(await buildXlsx({ transactions, categories, labels: L })) as never))[1] as { data: (string | number | null)[][] };
    const inv = summary.data.find((r) => r[0] === 'Investido')!;
    expect(inv[inv.length - 1]).toBe(250);
    const totals = summary.data.filter((r) => r[0] === 'Total');
    expect(totals[0][totals[0].length - 1]).toBe(10); // despesas: só os 10 €
  });

  it('isoToExcelDate usa meia-noite UTC', () => {
    expect(isoToExcelDate('2026-03-29').toISOString()).toBe('2026-03-29T00:00:00.000Z');
  });
});

describe('backup ZIP', () => {
  beforeEach(fresh);

  it('contém backup.json e manifest.json com contagens e checksum SHA-256', async () => {
    await seed();
    const data = await collectBackupData();
    const { bytes, manifest } = await buildBackupZip(data, '2026-12-19T10:00:00.000Z');
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(['backup.json', 'manifest.json']);
    const m = JSON.parse(strFromU8(files['manifest.json']));
    expect(m).toMatchObject({ appName: BACKUP_APP_NAME, schemaVersion: SCHEMA_VERSION, exportedAt: '2026-12-19T10:00:00.000Z' });
    expect(m.counts).toEqual({ transactions: 6, accounts: 0, balanceChecks: 0, categories: 2, rules: 1, descriptionRules: 1, profiles: 0, batches: 1, fxRates: 1, settings: 1 });
    expect(m.checksum).toBe(await sha256HexBytes(files['backup.json']));
    expect(manifest.checksum).toBe(m.checksum);
  });

  it('nomes de ficheiro', () => {
    expect(xlsxFileName('2026-12-19')).toBe('expense-tracker-2026-12-19.xlsx');
    expect(backupFileName('2026-12-19')).toBe('expense-tracker-backup-2026-12-19.zip');
  });

  const zipOf = async (backup: unknown, over: Record<string, unknown> = {}, tamper = false) => {
    const bytes = strToU8(JSON.stringify(backup));
    const manifest = { appName: BACKUP_APP_NAME, schemaVersion: SCHEMA_VERSION, exportedAt: 'x', counts: countsOf(backup as BackupData), checksum: await sha256HexBytes(bytes), ...over };
    return zipSync({ 'backup.json': tamper ? strToU8(JSON.stringify(backup) + ' ') : bytes, 'manifest.json': strToU8(JSON.stringify(manifest)) });
  };
  const empty: BackupData = { transactions: [], accounts: [], balanceChecks: [], categories: [], rules: [], descriptionRules: [], profiles: [], batches: [], fxRates: [], settings: null };

  it.each([
    ['ficheiro que não é ZIP', () => Promise.resolve(strToU8('isto não é um zip')), 'NOT_ZIP'],
    ['ZIP sem manifest', () => Promise.resolve(zipSync({ 'backup.json': strToU8('{}') })), 'MISSING_FILES'],
    ['ZIP sem backup.json', () => Promise.resolve(zipSync({ 'manifest.json': strToU8('{}') })), 'MISSING_FILES'],
    ['manifest ilegível', () => Promise.resolve(zipSync({ 'backup.json': strToU8('{}'), 'manifest.json': strToU8('{{') })), 'BAD_MANIFEST'],
    ['outra app', () => zipOf(empty, { appName: 'outra-app' }), 'WRONG_APP'],
    ['backup alterado (checksum)', () => zipOf(empty, {}, true), 'BAD_CHECKSUM'],
    ['versão mais recente', () => zipOf(empty, { schemaVersion: SCHEMA_VERSION + 1 }), 'TOO_NEW'],
    ['contagens que não batem', () => zipOf(empty, { counts: { transactions: 5 } }), 'BAD_DATA'],
    ['dados inválidos', () => zipOf({ ...empty, transactions: 'x' }), 'BAD_DATA'],
    ['transação sem montante', () => zipOf({ ...empty, transactions: [{ id: 'a', date: '2026-01-01' }] }), 'BAD_DATA'],
  ])('recusa: %s', async (_name, make, code) => {
    await expect(readBackup(await make())).rejects.toMatchObject({ code });
    await expect(readBackup(await make())).rejects.toBeInstanceOf(BackupError);
  });

  it('aceita um backup da versão 2 (sem regras de descrição) e migra-o', async () => {
    const { descriptionRules: _omit, ...v2 } = empty;
    const counts = { transactions: 0, categories: 0, rules: 0, profiles: 0, batches: 0, fxRates: 0, settings: 0 };
    const bytes = strToU8(JSON.stringify(v2));
    const zip = zipSync({
      'backup.json': bytes,
      'manifest.json': strToU8(JSON.stringify({ appName: BACKUP_APP_NAME, schemaVersion: 2, exportedAt: 'x', counts, checksum: await sha256HexBytes(bytes) })),
    });
    const parsed = await readBackup(zip);
    expect(parsed.fromVersion).toBe(2);
    expect(parsed.data.descriptionRules).toEqual([]);
  });

  it('aceita e migra um backup de uma versão anterior', async () => {
    const bytes = await zipOf(empty, { schemaVersion: 1 });
    const parsed = await readBackup(bytes);
    expect(parsed.fromVersion).toBe(1);
    expect(parsed.data.transactions).toEqual([]);
  });
});

describe('restaurar (critério 14)', () => {
  it('num dispositivo vazio repõe 100% dos dados (mesmas contagens do manifesto)', async () => {
    fresh();
    await seed();
    const original = await collectBackupData();
    const { bytes, manifest } = await buildBackupZip(original);

    fresh(); // dispositivo vazio
    const parsed = await readBackup(bytes);
    const res = await restoreBackup(parsed.data, 'replace');
    const restored = await collectBackupData();
    const counts = countsOf(restored);
    expect(counts).toEqual(manifest.counts);
    expect(res.transactions.added).toBe(manifest.counts.transactions);
    expect(restored.transactions.sort((a, b) => a.id.localeCompare(b.id))).toEqual(original.transactions.sort((a, b) => a.id.localeCompare(b.id)));
    expect(restored.categories).toEqual(original.categories);
    expect(restored.rules).toEqual(original.rules);
    expect(restored.descriptionRules).toEqual(original.descriptionRules);
    expect(restored.batches).toEqual(original.batches);
    expect(restored.fxRates).toEqual(original.fxRates);
    expect(restored.settings).toMatchObject({ language: 'en', onboardingDone: true, schemaVersion: SCHEMA_VERSION });
  });

  it('restaurar o mesmo backup outra vez em "juntar" não cria duplicados', async () => {
    fresh();
    await seed();
    const { bytes } = await buildBackupZip(await collectBackupData());
    fresh();
    const { data } = await readBackup(bytes);
    await restoreBackup(data, 'replace');
    const before = countsOf(await collectBackupData());
    const res = await restoreBackup(data, 'merge');
    expect(countsOf(await collectBackupData())).toEqual(before);
    for (const t of Object.values(res)) expect(t.added).toBe(0);
    expect(res.transactions.ignored).toBe(6);
  });

  it('"substituir" apaga os dados atuais', async () => {
    fresh();
    await seed();
    const { bytes } = await buildBackupZip(await collectBackupData());
    fresh();
    await createCategory({ name: 'Local' });
    await addTransaction(mk({ date: '2026-12-01', amount: -1, description: 'local' }));
    await restoreBackup((await readBackup(bytes)).data, 'replace');
    expect((await listCategories()).map((c) => c.name)).toEqual(['Casa', 'Supermercado']);
    expect((await listTransactions()).some((t) => t.description === 'local')).toBe(false);
  });

  it('"juntar": mantém o que existe, adiciona o que falta e o updatedAt mais recente prevalece', async () => {
    fresh();
    const { sup } = await seed();
    const backup = await collectBackupData();
    const bkTx = backup.transactions.find((t) => t.description === 'Mercadona')!;

    // dispositivo B: tem a mesma categoria e a mesma transação, mas editada mais tarde; tem uma transação própria
    fresh();
    await db.categories.add({ ...backup.categories.find((c) => c.id === sup.id)! });
    await db.transactions.add({ ...bkTx, description: 'Mercadona (editada no B)', updatedAt: '2999-01-01T00:00:00.000Z' });
    await addTransaction(mk({ date: '2026-12-01', amount: -9, description: 'só no B' }));
    const res = await restoreBackup(backup, 'merge');

    const all = await listTransactions();
    expect(all.find((t) => t.id === bkTx.id)?.description).toBe('Mercadona (editada no B)'); // o do B é mais recente
    expect(all.some((t) => t.description === 'só no B')).toBe(true);
    expect(all.length).toBe(1 + backup.transactions.length); // 5 novas + a do B (já existente) + a própria do B
    expect(res.transactions).toEqual({ added: backup.transactions.length - 1, updated: 0, ignored: 1 });

    // e o contrário: o backup é mais recente
    fresh();
    await db.categories.add({ ...backup.categories.find((c) => c.id === sup.id)! });
    await db.transactions.add({ ...bkTx, description: 'antiga', updatedAt: '2000-01-01T00:00:00.000Z' });
    const r2 = await restoreBackup(backup, 'merge');
    expect((await listTransactions()).find((t) => t.id === bkTx.id)?.description).toBe('Mercadona');
    expect(r2.transactions.updated).toBe(1);
  });

  it('"juntar": transações com o mesmo importHash não se duplicam, mesmo com ids diferentes', async () => {
    fresh();
    await seed();
    const backup = await collectBackupData();
    fresh();
    await addTransaction(mk({ date: '2026-10-31', amount: -30.52, description: 'Mercadona (importada no B)', source: 'csv', importHash: 'h1' }));
    const res = await restoreBackup(backup, 'merge');
    expect((await listTransactions()).filter((t) => t.importHash === 'h1').length).toBe(1);
    expect(res.transactions.ignored).toBe(1);
  });

  it('"juntar": categoria com o mesmo nome conta como a mesma e as referências são redirecionadas', async () => {
    fresh();
    const { sup } = await seed();
    const backup = await collectBackupData();
    fresh();
    const local = await createCategory({ name: 'SUPERMERCADO' }); // outro id, mesmo nome
    const res = await restoreBackup(backup, 'merge');
    expect((await listCategories()).map((c) => c.name).sort()).toEqual(['Casa', 'SUPERMERCADO']);
    const merc = (await listTransactions()).find((t) => t.description === 'Mercadona')!;
    expect(merc.categoryId).toBe(local.id);
    expect(merc.categoryId).not.toBe(sup.id);
    expect((await db.rules.toArray())[0].categoryId).toBe(local.id);
    expect(res.categories).toMatchObject({ added: 1, ignored: 1 });
  });

  it('"juntar" mantém as definições locais', async () => {
    fresh();
    await seed();
    const backup = await collectBackupData();
    fresh();
    await updateSettings({ language: 'pt-PT' });
    await restoreBackup(backup, 'merge');
    expect((await getSettings()).language).toBe('pt-PT');
  });

  it('restauro atómico: se algo falha a meio, não fica nada alterado', async () => {
    fresh();
    await seed();
    const backup = await collectBackupData();
    fresh();
    await createCategory({ name: 'Local' });
    // uma transação sem importHash, para o duplicado não ser simplesmente ignorado
    const t = backup.transactions.find((x) => !x.importHash)!;
    const broken: BackupData = { ...backup, transactions: [t, { ...t }] }; // o mesmo id duas vezes
    await expect(restoreBackup(broken, 'merge')).rejects.toBeTruthy();
    expect(await db.transactions.count()).toBe(0);
    expect((await listCategories()).map((c) => c.name)).toEqual(['Local']);
    expect(await db.rules.count()).toBe(0);
  });

  it('um ZIP inválido é recusado sem alterar nada', async () => {
    fresh();
    await seed();
    const before = countsOf(await collectBackupData());
    await expect(readBackup(strToU8('lixo'))).rejects.toMatchObject({ code: 'NOT_ZIP' });
    expect(countsOf(await collectBackupData())).toEqual(before);
  });
});

describe('lembrete de backup', () => {
  const s = (o: object) => ({ id: 'main', language: 'pt-PT', baseCurrency: 'EUR', schemaVersion: 2, lastBackupAt: null, backupReminderEnabled: true, onboardingDone: true, ...o }) as never;
  const tx = (createdAt: string, updatedAt = createdAt) => ({ createdAt, updatedAt }) as Transaction;
  const now = new Date('2026-12-19T12:00:00.000Z');

  it('sem transações ou desligado: nada', () => {
    expect(backupReminder(s({}), [], now)).toBeNull();
    expect(backupReminder(s({ backupReminderEnabled: false }), [tx('2026-01-01T00:00:00.000Z')], now)).toBeNull();
    expect(backupReminder(null, [tx('2026-01-01T00:00:00.000Z')], now)).toBeNull();
  });
  it('com backup recente: nada', () => {
    expect(backupReminder(s({ lastBackupAt: '2026-12-15T12:00:00.000Z' }), [tx('2026-12-18T00:00:00.000Z')], now)).toBeNull();
  });
  it('7 dias ou mais sem backup e com transações novas: avisa (9 dias)', () => {
    expect(backupReminder(s({ lastBackupAt: '2026-12-10T12:00:00.000Z' }), [tx('2026-12-12T00:00:00.000Z')], now)).toEqual({ days: 9, never: false });
  });
  it('sem transações novas desde o último backup: nada', () => {
    expect(backupReminder(s({ lastBackupAt: '2026-12-10T12:00:00.000Z' }), [tx('2026-12-01T00:00:00.000Z')], now)).toBeNull();
  });
  it('nunca fez backup: conta desde a transação mais antiga', () => {
    expect(backupReminder(s({}), [tx('2026-12-17T00:00:00.000Z')], now)).toBeNull();
    expect(backupReminder(s({}), [tx('2026-12-01T00:00:00.000Z'), tx('2026-12-18T00:00:00.000Z')], now)).toEqual({ days: 18, never: true });
  });
});

describe('partilha', () => {
  afterEach(() => vi.unstubAllGlobals());
  const file = new File(['x'], 'a.zip');

  it('canShareFiles depende do suporte do browser', () => {
    vi.stubGlobal('navigator', {});
    expect(canShareFiles([file])).toBe(false);
    vi.stubGlobal('navigator', { share: vi.fn(), canShare: () => true });
    expect(canShareFiles([file])).toBe(true);
    vi.stubGlobal('navigator', { share: vi.fn(), canShare: () => false });
    expect(canShareFiles([file])).toBe(false);
  });

  it('partilhar chama navigator.share de imediato e devolve "shared"', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { share, canShare: () => true });
    const p = shareOrDownload([file], 'T');
    expect(share).toHaveBeenCalledTimes(1); // síncrono: ainda antes de qualquer await
    expect(share).toHaveBeenCalledWith({ files: [file], title: 'T' });
    expect(await p).toBe('shared');
  });

  it('se o utilizador fecha o menu de partilha, devolve "cancelled" (não conta como backup)', async () => {
    vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(new DOMException('x', 'AbortError')), canShare: () => true });
    expect(await shareOrDownload([file], 'T')).toBe('cancelled');
  });
});
