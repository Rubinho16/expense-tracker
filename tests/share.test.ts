import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import readExcelFile from 'read-excel-file/node';
import { resetDbForTests } from '../src/data/db';
import {
  addTransaction, applyShareToAccount, createAccount, createCategory, deleteAccount, getTransaction, listRules, listTransactions, setTransactionsAccount,
  type NewTransaction,
} from '../src/data/repository';
import type { DraftRow } from '../src/data/types';
import { setClock } from '../src/domain/clock';
import { setFxFetcher } from '../src/domain/fx';
import { makeEditPatch, makeManualTransaction } from '../src/domain/manualTx';
import { myAmount, myBase, shareOf, sharePct } from '../src/domain/share';
import { collectBackupData } from '../src/export/backup';
import { buildXlsx, type XlsxLabels } from '../src/export/xlsx';
import { commitRows } from '../src/import/accept';
import { decodeCsv, REVOLUT_PROFILE } from '../src/import/csv';
import { buildDraft } from '../src/import/draft';
import { answerIncoming, incomingRows, incomingSuggestion, needsCategory, setCategory, setType } from '../src/import/draftOps';

const reason = (r: DraftRow) => r.reason.key;
const header = decodeCsv(new Uint8Array(readFileSync('fixtures/revolut-exemplo-testes.csv'))).text.split(/\r?\n/)[0];
const csv = (...lines: string[]) => [header, ...lines].join('\n') + '\n';
const JOINT = csv(
  'Card Payment,Current,2026-11-02 10:00:00,2026-11-03 10:00:00,Mercadona,-40.00,0.00,EUR,COMPLETED,960.00',
  'Transfer,Current,2026-11-03 10:00:00,2026-11-03 10:00:05,Rúben,500.00,0.00,EUR,COMPLETED,1460.00',
  'Transfer,Current,2026-11-04 10:00:00,2026-11-04 10:00:05,Parceira,500.00,0.00,EUR,COMPLETED,1960.00',
  'Card Refund,Current,2026-11-05 10:00:00,2026-11-06 10:00:00,Ikea,12.00,0.00,EUR,COMPLETED,1972.00',
  'Topup,Current,2026-11-06 10:00:00,2026-11-06 10:00:05,Top-up,100.00,0.00,EUR,COMPLETED,2072.00',
);

beforeEach(() => {
  resetDbForTests(`share-${Math.random()}`);
  setClock(new Date(2026, 10, 25, 12));
  setFxFetcher(async () => ({ date: '2026-11-17', rates: { HUF: 390 } }));
});

const tx = (o: Partial<NewTransaction>): NewTransaction => ({
  date: '2026-11-20', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '2026-11-20', fxPending: false, type: 'expense',
  categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
});

describe('funções da parte', () => {
  it('ausente = 100%; valores fora de 0..1 são ignorados', () => {
    expect(shareOf({})).toBe(1);
    expect(shareOf({ share: 0.5 })).toBe(0.5);
    expect(shareOf({ share: 2 })).toBe(1);
    expect(myAmount({ amount: -40, share: 0.5 })).toBe(-20);
    expect(myBase({ amountBase: -33.33, share: 0.5 })).toBe(-16.67);
    expect(sharePct(0.5)).toBe('50%');
    // transferências e investimentos: montante inteiro
    expect(myAmount({ amount: 500, share: 0.5, type: 'transfer' })).toBe(500);
    expect(myAmount({ amount: -300, share: 0.5, type: 'investment' })).toBe(-300);
    expect(myAmount({ amount: 1000, share: 0.5, type: 'income' })).toBe(500);
    expect(sharePct(0.333)).toBe('33,3%');
  });
  it('registo manual: o montante é o total; a parte fica guardada', () => {
    const t = makeManualTransaction({ amountAbs: 40, currency: 'EUR', date: '2026-11-20', categoryId: 'c', description: '', share: 0.5 }, { rate: 1, rateDate: '', pending: false });
    expect(t).toMatchObject({ amount: -40, amountBase: -40, share: 0.5 });
    expect(makeEditPatch({ amount: -40, type: 'expense', classification: null } as never, { amountAbs: 40, currency: 'EUR', date: '2026-11-20', categoryId: 'c', description: '', share: 1 }, { rate: 1, rateDate: '', pending: false }).share).toBe(1);
  });
});

describe('parte por conta', () => {
  it('mudar de conta passa a parte da conta nova; aplicar a parte às transações existentes', async () => {
    const pessoal = await createAccount({ name: 'Pessoal' });
    const casal = await createAccount({ name: 'Casal', share: 0.5 });
    const t1 = await addTransaction(tx({ accountId: pessoal.id, share: 1 }));
    await setTransactionsAccount([t1.id], casal.id);
    expect((await getTransaction(t1.id))?.share).toBe(0.5);
    await setTransactionsAccount([t1.id], null);
    expect((await getTransaction(t1.id))?.share).toBe(1);
    await setTransactionsAccount([t1.id], casal.id);
    const before = await applyShareToAccount(casal.id, 0.6);
    expect(before.length).toBe(1);
    expect((await getTransaction(t1.id))?.share).toBe(0.6);
    await deleteAccount(casal.id, { moveTo: pessoal.id });
    expect((await getTransaction(t1.id))?.share).toBe(1);
  });
});

describe('importar para uma conta partilhada', () => {
  it('as linhas levam a parte da conta; validar grava a parte (o total fica intacto)', async () => {
    const casal = await createAccount({ name: 'Casal', share: 0.5 });
    const d = await buildDraft({ fileName: 'c.csv', text: JOINT, profile: REVOLUT_PROFILE, accountId: casal.id, language: 'pt-PT' });
    expect(d.rows.every((r) => r.share === 0.5)).toBe(true);
    const merc = d.rows.find((r) => r.description === 'Mercadona')!;
    const cat = await createCategory({ name: 'Super' });
    await commitRows(setCategory(d, [merc.id], cat.id), [merc.id], reason);
    const saved = (await listTransactions())[0];
    expect(saved).toMatchObject({ amount: -40, amountBase: -40, share: 0.5, accountId: casal.id });
    expect(myAmount(saved)).toBe(-20);
  });

  it('entradas = "perguntar": ficam por decidir; reembolsos e Topup não perguntam', async () => {
    const casal = await createAccount({ name: 'Casal', share: 0.5, incomingAs: 'ask' });
    const pessoal = await createAccount({ name: 'Pessoal' });
    const d = await buildDraft({ fileName: 'c.csv', text: JOINT, profile: REVOLUT_PROFILE, accountId: casal.id, language: 'pt-PT' });
    const asked = incomingRows(d);
    expect(asked.map((r) => r.description).sort()).toEqual(['Parceira', 'Rúben']);
    expect(asked.every(needsCategory)).toBe(true);
    expect(d.rows.find((r) => r.description === 'Ikea')).toMatchObject({ type: 'expense', amount: 12 });
    expect(d.rows.find((r) => r.description === 'Top-up')).toMatchObject({ type: 'transfer' });
    expect(incomingSuggestion(asked[0])).toBe('transfer');

    const rub = asked.find((r) => r.description === 'Rúben')!;
    const par = asked.find((r) => r.description === 'Parceira')!;
    const answered = answerIncoming(d, { [rub.id]: { kind: 'transfer', from: pessoal.id }, [par.id]: { kind: 'transfer' } }, []);
    expect(incomingRows(answered)).toEqual([]);
    const r1 = answered.rows.find((r) => r.id === rub.id)!;
    expect(r1).toMatchObject({ type: 'transfer', counterAccountId: pessoal.id, categoryId: null, level: 'high' });
    expect(needsCategory(r1)).toBe(false);
    await commitRows(answered, [rub.id, par.id], reason);
    expect((await listTransactions()).find((t) => t.description === 'Rúben')).toMatchObject({ type: 'transfer', counterAccountId: pessoal.id });
    // a app aprende a resposta: na próxima importação sugere "transferência" para o mesmo remetente
    expect((await listRules()).find((r) => r.merchant === 'RUBEN')).toMatchObject({ type: 'transfer' });
  });

  it('responder "receita" deixa a linha a precisar de categoria; mudar o tipo no painel também responde', async () => {
    const casal = await createAccount({ name: 'Casal', share: 0.5, incomingAs: 'ask' });
    const d = await buildDraft({ fileName: 'c.csv', text: JOINT, profile: REVOLUT_PROFILE, accountId: casal.id, language: 'pt-PT' });
    const [a, b] = incomingRows(d);
    const asIncome = answerIncoming(d, { [a.id]: { kind: 'income' } }, []).rows.find((r) => r.id === a.id)!;
    expect(asIncome).toMatchObject({ type: 'income', amount: a.amount });
    expect(asIncome.incomingAsk).toBeUndefined();
    expect(needsCategory(asIncome)).toBe(true); // falta a categoria
    const viaPanel = setType(d, [b.id], 'transfer').rows.find((r) => r.id === b.id)!;
    expect(viaPanel).toMatchObject({ type: 'transfer' });
    expect(viaPanel.incomingAsk).toBeUndefined();
  });

  it('entradas = "transferência": passam logo a transferências', async () => {
    const casal = await createAccount({ name: 'Casal', incomingAs: 'transfer' });
    const d = await buildDraft({ fileName: 'c.csv', text: JOINT, profile: REVOLUT_PROFILE, accountId: casal.id, language: 'pt-PT' });
    expect(d.rows.find((r) => r.description === 'Rúben')).toMatchObject({ type: 'transfer', level: 'high' });
    expect(incomingRows(d)).toEqual([]);
  });
});

describe('Excel com a parte', () => {
  const L: XlsxLabels = {
    sheetTransactions: 'T', sheetSummary: 'R', sheetCategories: 'C', date: 'Data', description: 'D', merchant: 'M', category: 'Categoria',
    subcategory: 'Sub', type: 'Tipo', amount: 'Montante', currency: 'Moeda', amountEur: 'EUR', rate: 'Taxa', source: 'Origem', account: 'Conta',
    share: 'Parte', myEur: 'A tua parte (EUR)', counterAccount: 'Outra conta',
    types: { expense: 'Despesa', income: 'Receita', investment: 'Inv', transfer: 'Transf' }, sources: { manual: 'Manual', csv: 'CSV' },
    noCategory: 'Sem categoria', expenses: 'Despesas', income: 'Receitas', investments: 'Investimento', investedNet: 'Investido', total: 'Total', note: 'n',
    catName: 'Nome', catParent: 'P', catIcon: 'I', catColor: 'Cor', catOrder: 'O', catCount: 'N',
  };
  it('colunas Parte e A tua parte; o Resumo soma a parte do utilizador', async () => {
    const c = await createCategory({ name: 'Casa' });
    await addTransaction(tx({ amount: -40, amountBase: -40, share: 0.5, categoryId: c.id }));
    await addTransaction(tx({ amount: -10, amountBase: -10, categoryId: c.id }));
    const d = await collectBackupData();
    const sheets = (await readExcelFile(Buffer.from(await buildXlsx({ transactions: d.transactions, categories: d.categories, labels: L })) as never)) as { data: unknown[][] }[];
    const rows = sheets[0].data;
    expect(rows[0].slice(-3)).toEqual(['Parte', 'A tua parte (EUR)', 'Outra conta']);
    const half = rows.find((r) => r[6] === -40)!;
    expect(half.slice(-3, -1)).toEqual([0.5, -20]);
    const casa = sheets[1].data.find((r) => r[0] === 'Casa')!;
    expect(casa[casa.length - 1]).toBe(30); // 20 + 10
  });
});
