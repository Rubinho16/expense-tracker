import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDbForTests } from '../src/data/db';
import {
  addTransaction, createAccount, deleteTransactions, getTransaction, getTransferPartner, linkTransfers, listTransactions, restoreTransactions, unlinkTransfer,
  type NewTransaction,
} from '../src/data/repository';
import type { Account, DraftRow, Transaction } from '../src/data/types';
import { setClock } from '../src/domain/clock';
import { setFxFetcher } from '../src/domain/fx';
import { findPairCandidates, findPartner } from '../src/domain/pairs';
import { commitRows } from '../src/import/accept';
import { decodeCsv, REVOLUT_PROFILE } from '../src/import/csv';
import { buildDraft } from '../src/import/draft';
import { acceptPairs, dismissPairs, incomingRows, pairSuggestions } from '../src/import/draftOps';

const reason = (r: DraftRow) => r.reason.key;
const header = decodeCsv(new Uint8Array(readFileSync('fixtures/revolut-exemplo-testes.csv'))).text.split(/\r?\n/)[0];
const csv = (...lines: string[]) => [header, ...lines].join('\n') + '\n';

beforeEach(() => {
  resetDbForTests(`pairs-${Math.random()}`);
  setClock(new Date(2026, 10, 25, 12));
  setFxFetcher(async () => ({ date: '2026-11-17', rates: { HUF: 390 } }));
});

const tx = (o: Partial<NewTransaction>): NewTransaction => ({
  date: '2026-11-20', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '2026-11-20', fxPending: false, type: 'expense',
  categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
});
const acc = (id: string, o: Partial<Account> = {}): Account => ({
  id, name: id, icon: '', color: '', currency: 'EUR', share: 1, incomingAs: 'income', isInvestment: false, order: 0, createdAt: '', updatedAt: '', ...o,
});
const t = (id: string, accountId: string | null, amount: number, date: string, o: Partial<Transaction> = {}) =>
  ({ ...tx({ accountId, amount, amountBase: amount, date }), id, createdAt: '', updatedAt: '', ...o }) as Transaction;

describe('findPairCandidates', () => {
  const accounts = [acc('p'), acc('c'), acc('b', { isInvestment: true })];
  it('montantes opostos, contas diferentes, ±2 dias', () => {
    const r = findPairCandidates([
      t('a1', 'p', -500, '2026-11-01'), t('b1', 'c', 500, '2026-11-03'),
      t('a2', 'p', -50, '2026-11-01'), t('b2', 'c', 50, '2026-11-04'), // 3 dias: fora
      t('a3', 'p', -20, '2026-11-01'), t('b3', 'p', 20, '2026-11-01'), // mesma conta
      t('a4', 'p', -30, '2026-11-01'), t('b4', 'c', 30, '2026-11-01', { currency: 'USD' }), // moeda diferente
    ], accounts);
    expect(r.map((c) => [c.a.id, c.b.id])).toEqual([['a1', 'b1']]);
  });
  it('exclui corretoras, transações sem conta, investimentos e as já ligadas', () => {
    const r = findPairCandidates([
      t('a1', 'p', -100, '2026-11-01'), t('b1', 'b', 100, '2026-11-01'),
      t('a2', null, -200, '2026-11-01'), t('b2', 'c', 200, '2026-11-01'),
      t('a3', 'p', -300, '2026-11-01', { type: 'investment' }), t('b3', 'c', 300, '2026-11-01'),
      t('a4', 'p', -400, '2026-11-01', { transferPairId: 'x' }), t('b4', 'c', 400, '2026-11-01'),
    ], accounts);
    expect(r).toEqual([]);
  });
  it('cada transação entra num só par (a mais próxima primeiro)', () => {
    const r = findPairCandidates([
      t('a1', 'p', -500, '2026-11-01'), t('b1', 'c', 500, '2026-11-03'), t('b2', 'c', 500, '2026-11-01'),
    ], accounts);
    expect(r.map((c) => [c.a.id, c.b.id])).toEqual([['a1', 'b2']]);
  });
  it('findPartner ignora as já usadas', () => {
    const cands = [t('a1', 'p', -500, '2026-11-01'), t('a2', 'p', -500, '2026-11-02')];
    const row = { amount: 500, currency: 'EUR', date: '2026-11-02' };
    expect(findPartner(row, 'c', cands, new Set())?.id).toBe('a2');
    expect(findPartner(row, 'c', cands, new Set(['a2']))?.id).toBe('a1');
    expect(findPartner(row, 'p', cands, new Set())).toBeNull();
  });
});

describe('ligar e desligar', () => {
  it('linkTransfers põe as duas pontas como transferência com a outra conta; unlink desliga', async () => {
    const p = await createAccount({ name: 'Pessoal' });
    const c = await createAccount({ name: 'Casal', share: 0.5 });
    const a = await addTransaction(tx({ accountId: p.id, amount: -500, amountBase: -500, categoryId: 'cat' }));
    const b = await addTransaction(tx({ accountId: c.id, amount: 500, amountBase: 500, type: 'income', share: 0.5 }));
    const before = await linkTransfers([[a.id, b.id]]);
    expect(before.length).toBe(2);
    const a2 = (await getTransaction(a.id))!;
    const b2 = (await getTransaction(b.id))!;
    expect(a2).toMatchObject({ type: 'transfer', categoryId: null, counterAccountId: c.id, amount: -500 });
    expect(b2).toMatchObject({ type: 'transfer', counterAccountId: p.id, amount: 500 });
    expect(a2.transferPairId).toBeTruthy();
    expect(a2.transferPairId).toBe(b2.transferPairId);
    expect((await getTransferPartner(a2))?.id).toBe(b.id);
    // já ligadas: não liga outra vez
    expect(await linkTransfers([[a.id, b.id]])).toEqual([]);
    await unlinkTransfer(a.id);
    expect((await getTransaction(a.id))?.transferPairId).toBeNull();
    expect((await getTransaction(b.id))?.transferPairId).toBeNull();
    expect((await getTransaction(b.id))?.type).toBe('transfer');
  });
  it('apagar uma ponta desliga a outra; desfazer não deixa um par coxo', async () => {
    const p = await createAccount({ name: 'Pessoal' });
    const c = await createAccount({ name: 'Casal' });
    const a = await addTransaction(tx({ accountId: p.id, amount: -500, amountBase: -500 }));
    const b = await addTransaction(tx({ accountId: c.id, amount: 500, amountBase: 500, type: 'income' }));
    await linkTransfers([[a.id, b.id]]);
    const gone = (await getTransaction(a.id))!;
    await deleteTransactions([a.id]);
    expect((await getTransaction(b.id))?.transferPairId).toBeNull();
    await restoreTransactions([gone]);
    expect((await getTransaction(a.id))?.transferPairId).toBeNull();
  });
  it('apagar e repor as duas pontas mantém a ligação', async () => {
    const p = await createAccount({ name: 'Pessoal' });
    const c = await createAccount({ name: 'Casal' });
    const a = await addTransaction(tx({ accountId: p.id, amount: -500, amountBase: -500 }));
    const b = await addTransaction(tx({ accountId: c.id, amount: 500, amountBase: 500, type: 'income' }));
    await linkTransfers([[a.id, b.id]]);
    const legs = [(await getTransaction(a.id))!, (await getTransaction(b.id))!];
    await deleteTransactions([a.id, b.id]);
    await restoreTransactions(legs);
    const a2 = (await getTransaction(a.id))!;
    expect(a2.transferPairId).toBeTruthy();
    expect((await getTransferPartner(a2))?.id).toBe(b.id);
  });
});

describe('importar a outra ponta', () => {
  const JOINT = csv(
    'Transfer,Current,2026-11-03 10:00:00,2026-11-03 10:00:05,Rúben,500.00,0.00,EUR,COMPLETED,1460.00',
    'Card Payment,Current,2026-11-04 10:00:00,2026-11-04 10:00:05,Mercadona,-40.00,0.00,EUR,COMPLETED,1420.00',
  );
  it('sugere o par; aceitar e validar liga as duas pontas', async () => {
    const p = await createAccount({ name: 'Pessoal' });
    const c = await createAccount({ name: 'Casal', share: 0.5, incomingAs: 'ask' });
    const out = await addTransaction(tx({ accountId: p.id, amount: -500, amountBase: -500, date: '2026-11-02', description: 'Para casal', categoryId: 'cat' }));
    let d = await buildDraft({ fileName: 'c.csv', text: JOINT, profile: REVOLUT_PROFILE, accountId: c.id, language: 'pt-PT' });
    const sug = pairSuggestions(d);
    expect(sug.length).toBe(1);
    expect(sug[0].pairSuggestion).toEqual({ txId: out.id, accountId: p.id });
    // com sugestão de par, não pergunta "receita ou transferência"
    expect(incomingRows(d).map((r) => r.id)).not.toContain(sug[0].id);
    d = acceptPairs(d, [sug[0].id]);
    const row = d.rows.find((r) => r.id === sug[0].id)!;
    expect(row).toMatchObject({ type: 'transfer', categoryId: null, pairWith: out.id, counterAccountId: p.id });
    expect(pairSuggestions(d)).toEqual([]);
    await commitRows(d, [row.id], reason);
    const all = await listTransactions();
    const inLeg = all.find((x) => x.accountId === c.id && x.amount === 500)!;
    const outLeg = all.find((x) => x.id === out.id)!;
    expect(inLeg).toMatchObject({ type: 'transfer', counterAccountId: p.id });
    expect(outLeg).toMatchObject({ type: 'transfer', categoryId: null, counterAccountId: c.id });
    expect(inLeg.transferPairId).toBeTruthy();
    expect(inLeg.transferPairId).toBe(outLeg.transferPairId);
  });
  it('recusar a sugestão deixa a linha como estava', async () => {
    const p = await createAccount({ name: 'Pessoal' });
    const c = await createAccount({ name: 'Casal', incomingAs: 'ask' });
    await addTransaction(tx({ accountId: p.id, amount: -500, amountBase: -500, date: '2026-11-03' }));
    let d = await buildDraft({ fileName: 'c.csv', text: JOINT, profile: REVOLUT_PROFILE, accountId: c.id, language: 'pt-PT' });
    const id = pairSuggestions(d)[0].id;
    d = dismissPairs(d, [id]);
    expect(pairSuggestions(d)).toEqual([]);
    expect(d.rows.find((r) => r.id === id)?.pairSuggestion).toBeUndefined();
    expect(incomingRows(d).map((r) => r.id)).toContain(id);
  });
  it('contas de corretora não recebem sugestões', async () => {
    const p = await createAccount({ name: 'Pessoal' });
    const b = await createAccount({ name: 'Corretora', isInvestment: true });
    await addTransaction(tx({ accountId: p.id, amount: -500, amountBase: -500, date: '2026-11-03' }));
    const d = await buildDraft({ fileName: 'c.csv', text: JOINT, profile: REVOLUT_PROFILE, accountId: b.id, language: 'pt-PT' });
    expect(pairSuggestions(d)).toEqual([]);
  });
});
