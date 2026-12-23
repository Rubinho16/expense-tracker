import { beforeEach, describe, expect, it } from 'vitest';
import readExcelFile from 'read-excel-file/node';
import { strToU8, zipSync } from 'fflate';
import { db, resetDbForTests } from '../src/data/db';
import {
  addTransaction, createCategory, deleteCategory, listCategories, listTransactions, reorderCategories, updateCategory,
  type NewTransaction,
} from '../src/data/repository';
import { categoryLabel, childrenOf, rootId, topCategories, treeOrder, withDescendants } from '../src/domain/categories';
import { lastGrapheme, suggestEmoji, EMOJI_CHOICES } from '../src/domain/emoji';
import { sha256HexBytes } from '../src/domain/hash';
import { BACKUP_APP_NAME, collectBackupData, readBackup, restoreBackup } from '../src/export/backup';
import { buildXlsx, type XlsxLabels } from '../src/export/xlsx';

beforeEach(() => {
  resetDbForTests(`sub-${Math.random()}`);
});

const tx = (o: Partial<NewTransaction>): NewTransaction => ({
  date: '2026-11-20', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '2026-11-20', fxPending: false, type: 'expense',
  categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
});

describe('subcategorias (repositório)', () => {
  it('criar subcategorias, só um nível, nomes únicos entre irmãs', async () => {
    const casa = await createCategory({ name: 'Casa' });
    const lazer = await createCategory({ name: 'Lazer' });
    const renda = await createCategory({ name: 'Renda', parentId: casa.id });
    await createCategory({ name: 'Outros', parentId: casa.id });
    await createCategory({ name: 'Outros', parentId: lazer.id }); // o mesmo nome noutra principal é permitido
    await expect(createCategory({ name: 'OUTROS', parentId: casa.id })).rejects.toMatchObject({ code: 'DUPLICATE_NAME' });
    await expect(createCategory({ name: 'Sub', parentId: renda.id })).rejects.toMatchObject({ code: 'INVALID_PARENT' }); // sem 2º nível
    await expect(createCategory({ name: 'Sub', parentId: 'nao-existe' })).rejects.toMatchObject({ code: 'INVALID_PARENT' });
    const cats = await listCategories();
    expect(childrenOf(cats, casa.id).map((c) => c.name)).toEqual(['Renda', 'Outros']);
    expect(childrenOf(cats, casa.id).map((c) => c.order)).toEqual([0, 1]);
    expect(topCategories(cats).map((c) => c.name)).toEqual(['Casa', 'Lazer']);
  });

  it('mover uma categoria para dentro de outra e de volta; quem tem subcategorias não pode ser subcategoria', async () => {
    const casa = await createCategory({ name: 'Casa' });
    const agua = await createCategory({ name: 'Água' });
    await createCategory({ name: 'Renda', parentId: casa.id });
    const moved = await updateCategory(agua.id, { parentId: casa.id });
    expect(moved).toMatchObject({ parentId: casa.id, order: 1 });
    await expect(updateCategory(casa.id, { parentId: agua.id })).rejects.toMatchObject({ code: 'INVALID_PARENT' });
    const lazer = await createCategory({ name: 'Lazer' });
    await expect(updateCategory(casa.id, { parentId: lazer.id })).rejects.toMatchObject({ code: 'INVALID_PARENT' }); // tem subcategorias
    await expect(updateCategory(agua.id, { parentId: agua.id })).rejects.toMatchObject({ code: 'INVALID_PARENT' });
    const back = await updateCategory(agua.id, { parentId: null });
    expect(back.parentId).toBeNull();
    // a ordem das principais ficou compacta
    expect(topCategories(await listCategories()).map((c) => [c.name, c.order])).toEqual([['Casa', 0], ['Lazer', 1], ['Água', 2]]);
  });

  it('reordenar subcategorias da mesma principal', async () => {
    const casa = await createCategory({ name: 'Casa' });
    const a = await createCategory({ name: 'A', parentId: casa.id });
    const b = await createCategory({ name: 'B', parentId: casa.id });
    await reorderCategories([b.id, a.id]);
    expect(childrenOf(await listCategories(), casa.id).map((c) => c.name)).toEqual(['B', 'A']);
  });

  it('apagar uma principal apaga as subcategorias e move as transações e regras de todas', async () => {
    const casa = await createCategory({ name: 'Casa' });
    const renda = await createCategory({ name: 'Renda', parentId: casa.id });
    const outra = await createCategory({ name: 'Outra' });
    await addTransaction(tx({ categoryId: casa.id }));
    await addTransaction(tx({ categoryId: renda.id }));
    await db.rules.add({ id: 'r', merchant: 'SENHORIO', categoryId: renda.id, type: 'expense', confirmations: 1, corrections: 0, lastUsedAt: '', updatedAt: '' });
    await expect(deleteCategory(casa.id, renda.id)).rejects.toMatchObject({ code: 'INVALID_TARGET' }); // não pode ir para uma que vai ser apagada
    const res = await deleteCategory(casa.id, outra.id);
    expect(res).toEqual({ movedTransactions: 2, deletedCategories: 2 });
    expect((await listTransactions()).every((t) => t.categoryId === outra.id)).toBe(true);
    expect((await db.rules.get('r'))?.categoryId).toBe(outra.id);
    expect((await listCategories()).map((c) => c.name)).toEqual(['Outra']);
  });

  it('apagar uma subcategoria: as transações podem ir para a principal', async () => {
    const casa = await createCategory({ name: 'Casa' });
    const renda = await createCategory({ name: 'Renda', parentId: casa.id });
    await addTransaction(tx({ categoryId: renda.id }));
    await deleteCategory(renda.id, casa.id);
    expect((await listTransactions())[0].categoryId).toBe(casa.id);
  });

  it('a migração da base de dados para a v4 transforma as categorias antigas em principais', async () => {
    const cats = await listCategories();
    expect(cats).toEqual([]);
    await db.categories.add({ id: 'old', name: 'Antiga', icon: 'x', color: '#000', order: 0, createdAt: '', updatedAt: '' } as never);
    const c = await createCategory({ name: 'Nova', parentId: null });
    expect(c.parentId).toBeNull();
  });
});

describe('funções da árvore', () => {
  const C = (id: string, parentId: string | null, order: number) => ({ id, name: id, parentId, order, icon: '', color: '', createdAt: '', updatedAt: '' });
  const cats = [C('casa', null, 0), C('renda', 'casa', 1), C('agua', 'casa', 0), C('lazer', null, 1)];
  const byId = new Map(cats.map((c) => [c.id, c]));
  it('treeOrder, withDescendants, rootId e categoryLabel', () => {
    expect(treeOrder(cats).map((c) => c.id)).toEqual(['casa', 'agua', 'renda', 'lazer']);
    expect(withDescendants(cats, 'casa').sort()).toEqual(['agua', 'casa', 'renda']);
    expect(rootId(byId, 'renda')).toBe('casa');
    expect(rootId(byId, 'lazer')).toBe('lazer');
    expect(rootId(byId, null)).toBeNull();
    expect(categoryLabel(byId, 'renda')).toBe('casa › renda');
    expect(categoryLabel(byId, 'lazer')).toBe('lazer');
  });
});

describe('emojis', () => {
  it.each([
    ['Supermercado', '🛒'],
    ['Restaurantes', '🍽️'],
    ['Casa', '🏠'],
    ['Renda', '🔑'],
    ['Eletricidade', '💡'],
    ['Água', '💧'],
    ['Transportes', '🚆'],
    ['Combustível', '⛽'],
    ['Saúde', '🩺'],
    ['Farmácia', '💊'],
    ['Subscrições', '📺'],
    ['Lazer', '🎉'],
    ['Viagens', '✈️'],
    ['Ginásio', '🏋️'],
    ['Roupa', '👕'],
    ['Animais', '🐾'],
    ['Groceries', '🛒'],
    ['Seguros', '🛡️'],
    ['Car wash', '🚗'],
    ['Outros', '📦'],
    ['Cartão', null], // "car" só bate como palavra inteira
  ])('%s -> %s', (name, emoji) => expect(suggestEmoji(name)).toBe(emoji));

  it('lastGrapheme aceita emojis com vários códigos', () => {
    expect(lastGrapheme('🏷️')).toBe('🏷️');
    expect(lastGrapheme('🏷️🛒')).toBe('🛒');
    expect(lastGrapheme('👨‍👩‍👧')).toBe('👨‍👩‍👧');
    expect(lastGrapheme('🇵🇹')).toBe('🇵🇹');
    expect(lastGrapheme('')).toBe('');
  });

  it('a grelha não tem repetidos', () => {
    expect(new Set(EMOJI_CHOICES).size).toBe(EMOJI_CHOICES.length);
  });
});

describe('Excel e backup com subcategorias', () => {
  const L: XlsxLabels = {
    sheetTransactions: 'T', sheetSummary: 'R', sheetCategories: 'C', date: 'Data', description: 'D', merchant: 'M', category: 'Categoria',
    subcategory: 'Subcategoria', type: 'Tipo', amount: 'Montante', currency: 'Moeda', amountEur: 'EUR', rate: 'Taxa', source: 'Origem', account: 'Conta', share: 'Parte', myEur: 'A tua parte (EUR)', counterAccount: 'Outra conta',
    types: { expense: 'Despesa', income: 'Receita', investment: 'Inv', transfer: 'Transf' }, sources: { manual: 'Manual', csv: 'CSV' }, noCategory: 'Sem categoria',
    expenses: 'Despesas', income: 'Receitas', investments: 'Investimento', investedNet: 'Investido', total: 'Total', note: 'n', catName: 'Nome', catParent: 'Principal', catIcon: 'I', catColor: 'Cor', catOrder: 'O', catCount: 'N',
  };

  it('Excel: categoria principal + subcategoria; o resumo soma as subcategorias na principal', async () => {
    const casa = await createCategory({ name: 'Casa' });
    const renda = await createCategory({ name: 'Renda', parentId: casa.id });
    await addTransaction(tx({ date: '2026-11-01', amount: -950, amountBase: -950, categoryId: renda.id }));
    await addTransaction(tx({ date: '2026-11-02', amount: -40, amountBase: -40, categoryId: casa.id }));
    const d = await collectBackupData();
    const sheets = (await readExcelFile(Buffer.from(await buildXlsx({ transactions: d.transactions, categories: d.categories, labels: L })) as never)) as { data: unknown[][] }[];
    const rows = sheets[0].data;
    const rendaRow = rows.find((r) => r[6] === -950)!;
    expect([rendaRow[3], rendaRow[4]]).toEqual(['Casa', 'Renda']);
    const casaRow = rows.find((r) => r[6] === -40)!;
    expect(casaRow[3]).toBe('Casa');
    expect(casaRow[4] ?? '').toBe('');
    const summary = sheets[1].data;
    const casaSum = summary.find((r) => r[0] === 'Casa')!;
    expect(casaSum[casaSum.length - 1]).toBe(990);
    expect(summary.some((r) => r[0] === 'Renda')).toBe(false);
    expect(sheets[2].data.find((r) => r[0] === 'Renda')![1]).toBe('Casa');
  });

  it('backup: restaura a árvore; juntar com uma principal do mesmo nome junta as subcategorias nela', async () => {
    const casa = await createCategory({ name: 'Casa' });
    const renda = await createCategory({ name: 'Renda', parentId: casa.id });
    await addTransaction(tx({ categoryId: renda.id, description: 'renda nov' }));
    const backup = await collectBackupData();

    resetDbForTests(`sub-b-${Math.random()}`);
    await restoreBackup(backup, 'replace');
    const cats = await listCategories();
    expect(cats.find((c) => c.name === 'Renda')!.parentId).toBe(cats.find((c) => c.name === 'Casa')!.id);

    // outro dispositivo com "CASA" (outro id) e uma subcategoria "renda" própria
    resetDbForTests(`sub-c-${Math.random()}`);
    const localCasa = await createCategory({ name: 'CASA' });
    const localRenda = await createCategory({ name: 'renda', parentId: localCasa.id });
    const res = await restoreBackup(backup, 'merge');
    expect(res.categories).toMatchObject({ added: 0, ignored: 2 });
    const t = (await listTransactions()).find((x) => x.description === 'renda nov')!;
    expect(t.categoryId).toBe(localRenda.id);
  });

  it('backup v3 (sem parentId) é aceite: as categorias passam a principais', async () => {
    const data = {
      transactions: [], rules: [], descriptionRules: [], profiles: [], batches: [], fxRates: [], settings: null,
      categories: [{ id: 'a', name: 'Casa', icon: '🏠', color: '#000', order: 0, createdAt: '', updatedAt: '' }],
    };
    const bytes = strToU8(JSON.stringify(data));
    const counts = { transactions: 0, categories: 1, rules: 0, descriptionRules: 0, profiles: 0, batches: 0, fxRates: 0, settings: 0 };
    const zip = zipSync({
      'backup.json': bytes,
      'manifest.json': strToU8(JSON.stringify({ appName: BACKUP_APP_NAME, schemaVersion: 3, exportedAt: 'x', counts, checksum: await sha256HexBytes(bytes) })),
    });
    const parsed = await readBackup(zip);
    expect(parsed.data.categories[0].parentId).toBeNull();
  });

  it('backup com uma subcategoria de uma subcategoria: passa a principal (só um nível)', async () => {
    const C = (id: string, parentId: string | null) => ({ id, name: id, parentId, icon: '', color: '', order: 0, createdAt: '', updatedAt: '' });
    const data = { transactions: [], rules: [], descriptionRules: [], profiles: [], batches: [], fxRates: [], settings: null, categories: [C('a', null), C('b', 'a'), C('c', 'b'), C('d', 'zz')] };
    const bytes = strToU8(JSON.stringify(data));
    const counts = { transactions: 0, categories: 4, rules: 0, descriptionRules: 0, profiles: 0, batches: 0, fxRates: 0, settings: 0 };
    const zip = zipSync({
      'backup.json': bytes,
      'manifest.json': strToU8(JSON.stringify({ appName: BACKUP_APP_NAME, schemaVersion: 4, exportedAt: 'x', counts, checksum: await sha256HexBytes(bytes) })),
    });
    const cats = (await readBackup(zip)).data.categories;
    expect(cats.map((c) => [c.id, c.parentId])).toEqual([['a', null], ['b', 'a'], ['c', null], ['d', null]]);
  });
});
