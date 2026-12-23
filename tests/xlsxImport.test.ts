import { beforeEach, describe, expect, it } from 'vitest';
import writeExcelFile from 'write-excel-file/node';
import { resetDbForTests } from '../src/data/db';
import { addTransaction, createCategory, deleteBatch, listBatchesWithCounts, listCategories, listRules, listTransactions, restoreBatch } from '../src/data/repository';
import type { DraftRow } from '../src/data/types';
import { resolveCategoryName } from '../src/domain/categories';
import { setClock } from '../src/domain/clock';
import { setFxFetcher } from '../src/domain/fx';
import { buildTemplateXlsx } from '../src/export/template';
import { commitRows } from '../src/import/accept';
import { appTypeOf, parseRows, findProfile } from '../src/import/csv';
import { buildDraft } from '../src/import/draft';
import { applyTypeMapping, filterRows, guessKind, missingCategories, needsCategory, resolveFileCategories, setCategory, setType, stats, unknownTypes } from '../src/import/draftOps';
import { excelAmount, excelDate, isXlsx, readXlsxTable } from '../src/import/xlsxImport';

const reason = (r: DraftRow) => r.reason.key;

beforeEach(() => {
  resetDbForTests(`xl-${Math.random()}`);
  setClock(new Date(2026, 11, 22, 12));
  setFxFetcher(async () => ({ date: '2026-11-17', rates: { HUF: 390 } }));
});

async function xlsx(rows: unknown[][], sheet = 'Transações'): Promise<Uint8Array> {
  const buf = await writeExcelFile([{ sheet, data: rows as never }] as never).toBuffer();
  return new Uint8Array(buf);
}

const HEADER = ['Data', 'Descrição', 'Montante', 'Moeda', 'Categoria', 'Subcategoria', 'Tipo'];
const d = (iso: string) => ({ value: new Date(iso + 'T00:00:00.000Z'), format: 'dd/mm/yyyy' });

describe('células do Excel', () => {
  it('datas: Date, número de série e texto (dd/mm/aaaa primeiro)', () => {
    expect(excelDate(new Date('2026-10-31T00:00:00.000Z'))).toBe('2026-10-31');
    expect(excelDate(46326)).toBe('2026-10-31');
    expect(excelDate('31/10/2026')).toBe('2026-10-31');
    expect(excelDate('2026-10-31')).toBe('2026-10-31');
    expect(excelDate('03/04/2026')).toBe('2026-04-03');
    expect(excelDate('lixo')).toBe('lixo');
  });
  it('montantes: número ou texto com moeda, milhares e sinal', () => {
    expect(excelAmount(-12.5)).toBe('-12.5');
    expect(excelAmount('12,50 €')).toBe('12.50');
    expect(excelAmount('-1.234,56')).toBe('-1234.56');
    expect(excelAmount('1,234.56')).toBe('1234.56');
    expect(excelAmount('(12.50)')).toBe('-12.50');
    expect(excelAmount('1.234')).toBe('1234');
    expect(excelAmount('0.123')).toBe('0.123');
    expect(excelAmount('abc')).toBe('abc');
  });
  it('isXlsx pelo nome ou pela assinatura ZIP', () => {
    expect(isXlsx(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), 'x.bin')).toBe(true);
    expect(isXlsx(new Uint8Array([0x44]), 'dados.XLSX')).toBe(true);
    expect(isXlsx(new Uint8Array([0x44]), 'dados.csv')).toBe(false);
  });
  it('tipos genéricos em português e inglês', () => {
    expect(['Despesa', 'expense', 'Débito', 'Pagamento'].map(appTypeOf)).toEqual(['expense', 'expense', 'expense', 'expense']);
    expect(['Receita', 'Income', 'Crédito'].map(appTypeOf)).toEqual(['income', 'income', 'income']);
    expect(['Transferência', 'transfer'].map(appTypeOf)).toEqual(['transfer', 'transfer']);
    expect(['Reembolso', 'Refund'].map(appTypeOf)).toEqual(['refund', 'refund']);
    expect(['outcome', 'Outgoing', 'spending', 'Purchase'].map(appTypeOf)).toEqual(['expense', 'expense', 'expense', 'expense']);
    expect(['Deposit', 'salary'].map(appTypeOf)).toEqual(['income', 'income']);
    expect(['investment', 'Investimento', 'ETF', 'Ações', 'broker'].map(appTypeOf)).toEqual(['investment', 'investment', 'investment', 'investment', 'investment']);
    expect(['Resgate', 'divest', 'Investment withdrawal'].map(appTypeOf)).toEqual(['divest', 'divest', 'divest']);
    expect([appTypeOf(''), appTypeOf('xyz'), appTypeOf('mesada')]).toEqual([null, null, null]);
  });
});

describe('resolveCategoryName', () => {
  it('por nome, com subcategoria, ou só pelo nome da subcategoria', async () => {
    const casa = await createCategory({ name: 'Casa' });
    const renda = await createCategory({ name: 'Renda', parentId: casa.id });
    const cats = await listCategories();
    expect(resolveCategoryName(cats, 'casa', null)).toEqual({ id: casa.id });
    expect(resolveCategoryName(cats, 'CASA', 'renda')).toEqual({ id: renda.id });
    expect(resolveCategoryName(cats, 'Renda', null)).toEqual({ id: renda.id });
    expect(resolveCategoryName(cats, 'casa', 'Água')).toEqual({ missing: { name: 'Casa', sub: 'Água' } });
    expect(resolveCategoryName(cats, 'Ginásio', '')).toEqual({ missing: { name: 'Ginásio', sub: null } });
    expect(resolveCategoryName(cats, '', '')).toBeNull();
  });
});

describe('ler um Excel', () => {
  it('reconhece as colunas pelo nome, normaliza datas e montantes, e aceita colunas noutra ordem', async () => {
    const bytes = await xlsx([
      ['Montante', 'Data', 'Descricao', 'Categoria'], // sem acento, outra ordem, sem moeda/tipo
      [-12.5, d('2026-10-31'), 'Café', 'Restaurantes'],
      ['20,00 €', '01/11/2026', 'Jantar', 'Restaurantes'],
      [null, null, null, null], // linha vazia é ignorada
    ]);
    const res = await readXlsxTable(bytes, 'meu.xlsx');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.table.headers).toEqual(['Data', 'Descricao', 'Montante', 'Categoria']);
    expect(res.table.rows).toEqual([
      ['2026-10-31', 'Café', '-12.5', 'Restaurantes'],
      ['2026-11-01', 'Jantar', '20.00', 'Restaurantes'],
    ]);
    const parsed = parseRows(res.table, res.profile);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.map((r) => [r.date, r.amount, r.currency, r.categoryName])).toEqual([
      ['2026-10-31', -12.5, 'EUR', 'Restaurantes'],
      ['2026-11-01', 20, 'EUR', 'Restaurantes'],
    ]);
  });

  it('recusa um Excel sem as colunas Data, Descrição e Montante; e um modelo vazio', async () => {
    expect(await readXlsxTable(await xlsx([['Nome', 'Valor'], ['x', 1]]), 'a.xlsx')).toEqual({ ok: false, reason: 'not-template' });
    expect(await readXlsxTable(await xlsx([HEADER]), 'a.xlsx')).toEqual({ ok: false, reason: 'empty' });
  });

  it('o modelo gerado pela app é reconhecido (folha Transações; folhas Categorias e Como preencher)', async () => {
    const casa = await createCategory({ name: 'Casa' });
    await createCategory({ name: 'Renda', parentId: casa.id });
    const L = {
      sheetTransactions: 'Transações', sheetCategories: 'Categorias', sheetHelp: 'Como preencher',
      date: 'Data', description: 'Descrição', amount: 'Montante', currency: 'Moeda', category: 'Categoria', subcategory: 'Subcategoria', type: 'Tipo',
      help: ['Como preencher', 'linha'],
    };
    const tpl = await buildTemplateXlsx(await listCategories(), L);
    expect(await readXlsxTable(tpl, 'modelo.xlsx')).toEqual({ ok: false, reason: 'empty' }); // o modelo vem vazio
    const { default: readExcelFile } = await import('read-excel-file/node');
    const sheets = (await readExcelFile(Buffer.from(tpl) as never)) as { sheet: string; data: unknown[][] }[];
    expect(sheets.map((s) => s.sheet)).toEqual(['Transações', 'Categorias', 'Como preencher']);
    expect(sheets[0].data[0]).toEqual(HEADER);
    expect(sheets[1].data).toEqual([['Categoria', 'Subcategoria'], ['Casa', null], ['Casa', 'Renda']]);
  });
});

describe('importar um Excel (do modelo) até à lista de transações', () => {
  const rows = [
    HEADER,
    [d('2026-10-31'), 'Mercadona', 30.52, 'EUR', 'Supermercado', null, 'Despesa'], // despesa em positivo
    [d('2026-11-01'), 'Renda novembro', -950, null, 'casa', 'renda', null], // nomes em minúsculas; moeda vazia
    [d('2026-11-02'), 'Ginásio', 35, 'EUR', 'Desporto', 'Ginásio', 'Despesa'], // categoria e subcategoria que não existem
    [d('2026-11-03'), 'Salário', 1500, 'EUR', null, null, 'Receita'],
    [d('2026-11-04'), 'Poupança', -200, 'EUR', null, null, 'Transferência'],
    [d('2026-11-05'), 'Devolução Zara', 19.99, 'EUR', 'Roupa', null, 'Reembolso'],
    [d('2026-11-06'), 'Sem categoria', -5, 'EUR', null, null, null],
    ['data-errada', 'X', 1, 'EUR', null, null, null],
  ];

  const prepare = async () => {
    const casa = await createCategory({ name: 'Casa' });
    await createCategory({ name: 'Renda', parentId: casa.id });
    await createCategory({ name: 'Supermercado' });
    await createCategory({ name: 'Roupa' });
    const x = await readXlsxTable(await xlsx(rows), 'historico.xlsx');
    if (!x.ok) throw new Error('não leu');
    return buildDraft({ fileName: 'historico.xlsx', table: x.table, profile: x.profile, language: 'pt-PT' });
  };

  it('tipo e sinal pelo ficheiro; categorias resolvidas pelo nome; as que faltam ficam por criar', async () => {
    const draft = await prepare();
    const by = (desc: string) => draft.rows.find((r) => r.description === desc)!;
    const cats = await listCategories();
    const id = (name: string) => cats.find((c) => c.name === name)!.id;

    expect(by('Mercadona')).toMatchObject({ amount: -30.52, type: 'expense', categoryId: id('Supermercado'), level: 'high' });
    expect(by('Mercadona').reason).toMatchObject({ key: 'reason.fromFile', params: { name: 'Supermercado' } });
    expect(by('Renda novembro')).toMatchObject({ amount: -950, currency: 'EUR', categoryId: id('Renda') });
    expect(by('Renda novembro').reason.params?.name).toBe('Casa › Renda');
    expect(by('Ginásio')).toMatchObject({ amount: -35, categoryId: null, level: 'low', fileCategory: { name: 'Desporto', sub: 'Ginásio' } });
    expect(by('Salário')).toMatchObject({ amount: 1500, type: 'income' });
    expect(by('Poupança')).toMatchObject({ type: 'transfer', categoryId: null, level: 'high' });
    expect(by('Devolução Zara')).toMatchObject({ amount: 19.99, type: 'expense', categoryId: id('Roupa') });
    expect(by('Sem categoria')).toMatchObject({ type: 'expense', categoryId: null, level: 'low' });
    expect(draft.errors.map((e) => e.reason)).toEqual(['date']);
    expect(draft.duplicateScope).toBe('all');
    expect(missingCategories(draft)).toEqual([{ name: 'Desporto', sub: 'Ginásio', count: 1 }]);
  });

  it('criar as categorias em falta resolve as linhas; validar grava e aprende', async () => {
    const draft = await prepare();
    const desporto = await createCategory({ name: 'Desporto' });
    await createCategory({ name: 'Ginásio', parentId: desporto.id });
    const resolved = resolveFileCategories(draft, await listCategories());
    expect(missingCategories(resolved)).toEqual([]);
    const gin = resolved.rows.find((r) => r.description === 'Ginásio')!;
    expect(gin).toMatchObject({ level: 'high' });
    expect(gin.fileCategory).toBeUndefined();
    expect(resolveFileCategories(resolved, await listCategories())).toBe(resolved); // nada a mudar

    // receitas sem categoria também ficam por classificar (como no Revolut)
    const pending = resolved.rows.filter((r) => r.description === 'Sem categoria' || r.description === 'Salário').map((r) => r.id);
    const ready = setCategory(resolved, pending, desporto.id);
    expect(stats(ready).blocking).toBe(0);
    const res = await commitRows(ready, ready.rows.map((r) => r.id), reason);
    expect(res.imported).toBe(7);
    expect(res.finished).toBe(true);
    const txs = await listTransactions();
    expect(txs.find((t) => t.description === 'Ginásio')?.categoryId).toBe(gin.categoryId);
    expect((await listRules()).find((r) => r.merchant === 'MERCADONA')).toBeTruthy();
  });

  it('importar o mesmo Excel outra vez: duplicados', async () => {
    const draft = await prepare();
    await commitRows(draft, draft.rows.map((r) => r.id), reason);
    const x = await readXlsxTable(await xlsx(rows), 'historico.xlsx');
    if (!x.ok) throw new Error();
    const again = await buildDraft({ fileName: 'h.xlsx', table: x.table, profile: x.profile, language: 'pt-PT' });
    const validated = new Set((await listTransactions()).map((t) => t.importHash));
    expect(again.rows.filter((r) => validated.has(r.hash)).every((r) => r.origin === 'duplicate')).toBe(true);
  });

  it('sobreposição com outra importação: marca possíveis duplicados (mesmo montante, ±2 dias), contra todas as transações', async () => {
    await addTransaction({
      date: '2026-10-30', amount: -30.52, currency: 'EUR', amountBase: -30.52, fxRate: 1, fxRateDate: '2026-10-30', fxPending: false, type: 'expense',
      categoryId: null, description: 'Mercadona (Revolut)', merchant: 'MERCADONA', source: 'csv', importBatchId: 'b', importHash: 'h', classification: null,
    });
    const draft = await prepare();
    const merc = draft.rows.find((r) => r.description === 'Mercadona')!;
    expect(merc.possibleManualDuplicateId).toBeTruthy();
    expect(stats(draft).possibleDup).toBe(1);
    expect(filterRows(draft, 'possibleDup').map((r) => r.description)).toEqual(['Mercadona']);
  });

  it('o perfil Revolut continua a só comparar com transações manuais', () => {
    expect(findProfile(['Type', 'Product', 'Started Date', 'Completed Date', 'Description', 'Amount', 'Fee', 'Currency', 'State', 'Balance'], [])?.id).toBe('revolut');
  });
});

describe('tipos do ficheiro: income / outcome / investment, e tipos desconhecidos', () => {
  const rows = [
    HEADER,
    [d('2026-11-01'), 'Salário', 1500, 'EUR', null, null, 'income'],
    [d('2026-11-02'), 'Mercadona', 30, 'EUR', 'Supermercado', null, 'outcome'],
    [d('2026-11-03'), 'ETF mensal', 200, 'EUR', 'Investimentos', null, 'investment'],
    [d('2026-11-04'), 'Venda de ações', 80, 'EUR', null, null, 'Resgate'],
    [d('2026-11-05'), 'Mesada', 20, 'EUR', 'Supermercado', null, 'mesada'],
    [d('2026-11-06'), 'Mesada 2', 20, 'EUR', 'Supermercado', null, 'MESADA'],
  ];
  const build = async () => {
    await createCategory({ name: 'Supermercado' });
    await createCategory({ name: 'Investimentos' });
    const x = await readXlsxTable(await xlsx(rows), 'h.xlsx');
    if (!x.ok) throw new Error();
    return buildDraft({ fileName: 'h.xlsx', table: x.table, profile: x.profile, language: 'pt-PT' });
  };

  it('outcome = despesa negativa; investment = investimento (contribuição, sem categoria); resgate = investimento positivo', async () => {
    const dft = await build();
    const by = (desc: string) => dft.rows.find((r) => r.description === desc)!;
    expect(by('Salário')).toMatchObject({ type: 'income', amount: 1500 });
    expect(by('Mercadona')).toMatchObject({ type: 'expense', amount: -30, level: 'high' });
    expect(by('ETF mensal')).toMatchObject({ type: 'investment', amount: -200, categoryId: null, level: 'high' });
    expect(needsCategory(by('ETF mensal'))).toBe(false);
    expect(by('Venda de ações')).toMatchObject({ type: 'investment', amount: 80, categoryId: null });
  });

  it('um tipo desconhecido fica por decidir e bloqueia a validação até escolher', async () => {
    const dft = await build();
    const m = dft.rows.find((r) => r.description === 'Mesada')!;
    expect(m).toMatchObject({ typeRawUnknown: 'mesada', amount: 20, level: 'low' });
    expect(needsCategory(m)).toBe(true);
    expect(unknownTypes(dft)).toEqual([{ value: 'mesada', count: 2 }]); // sem distinguir maiúsculas
    expect(guessKind('investment')).toBe('investment');
    expect(guessKind('poupança')).toBe('transfer');
    expect(guessKind('xpto')).toBe('expense');

    const asExpense = applyTypeMapping(dft, { MESADA: 'expense' }, await listCategories());
    const m2 = asExpense.rows.find((r) => r.description === 'Mesada')!;
    const sup = (await listCategories()).find((c) => c.name === 'Supermercado')!;
    expect(m2).toMatchObject({ type: 'expense', amount: -20, amountBase: -20, categoryId: sup.id, level: 'high' });
    expect(m2.typeRawUnknown).toBeUndefined();
    expect(unknownTypes(asExpense)).toEqual([]);

    const asInvestment = applyTypeMapping(dft, { mesada: 'investment' }, await listCategories());
    expect(asInvestment.rows.find((r) => r.description === 'Mesada')).toMatchObject({ type: 'investment', amount: -20, categoryId: null, level: 'high' });

    const one = setType(dft, [dft.rows.find((r) => r.description === 'Mesada 2')!.id], 'income');
    expect(one.rows.find((r) => r.description === 'Mesada 2')).toMatchObject({ type: 'income', amount: 20 });
  });

  it('validar investimentos grava o tipo e não cria regras de categoria', async () => {
    const dft = await build();
    const ids = dft.rows.filter((r) => r.type === 'investment').map((r) => r.id);
    const res = await commitRows(dft, ids, reason);
    expect(res.imported).toBe(2);
    expect((await listTransactions()).every((t) => t.type === 'investment' && t.categoryId === null)).toBe(true);
    expect(await listRules()).toEqual([]);
  });
});

describe('histórico de importações', () => {
  it('apagar as transações de uma importação e desfazer', async () => {
    await createCategory({ name: 'Supermercado' });
    const x = await readXlsxTable(await xlsx([HEADER, [d('2026-10-31'), 'Mercadona', -3, 'EUR', 'Supermercado', null, null], [d('2026-11-01'), 'Lidl', -4, 'EUR', 'Supermercado', null, null]]), 'a.xlsx');
    if (!x.ok) throw new Error();
    const dft = await buildDraft({ fileName: 'a.xlsx', table: x.table, profile: x.profile, language: 'pt-PT' });
    await commitRows(dft, dft.rows.map((r) => r.id), reason);
    await addTransaction({
      date: '2026-11-05', amount: -1, currency: 'EUR', amountBase: -1, fxRate: 1, fxRateDate: '2026-11-05', fxPending: false, type: 'expense',
      categoryId: null, description: 'manual', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null,
    });
    const [item] = await listBatchesWithCounts();
    expect(item).toMatchObject({ count: 2, batch: { fileName: 'a.xlsx' } });

    const removed = await deleteBatch(item.batch.id);
    expect(removed.transactions.length).toBe(2);
    expect((await listTransactions()).map((t) => t.description)).toEqual(['manual']);
    expect(await listBatchesWithCounts()).toEqual([]);

    // depois de apagar, o mesmo ficheiro volta a poder ser importado (não é duplicado)
    const again = await buildDraft({ fileName: 'a.xlsx', table: x.table, profile: x.profile, language: 'pt-PT' });
    expect(again.rows.every((r) => r.origin === 'ok')).toBe(true);

    await restoreBatch(removed);
    expect((await listTransactions()).length).toBe(3);
    expect((await listBatchesWithCounts())[0].count).toBe(2);
  });
});
