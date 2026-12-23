import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDbForTests } from '../src/data/db';
import { addTransaction, createAccount, createCategory, type NewTransaction } from '../src/data/repository';
import type { DraftRow } from '../src/data/types';
import { setClock } from '../src/domain/clock';
import { setFxFetcher } from '../src/domain/fx';
import { commitRows, isValidatable } from '../src/import/accept';
import { decodeCsv, REVOLUT_PROFILE } from '../src/import/csv';
import { buildDraft } from '../src/import/draft';
import { answerDups, copyClassification, dupRows, dupSuggestion, needsCategory, setCategory, similarToValidate, stats } from '../src/import/draftOps';

const reason = (r: DraftRow) => r.reason.key;
const header = decodeCsv(new Uint8Array(readFileSync('fixtures/revolut-exemplo-testes.csv'))).text.split(/\r?\n/)[0];
const csv = (...lines: string[]) => [header, ...lines].join('\n') + '\n';
const tx = (o: Partial<NewTransaction>): NewTransaction => ({
  date: '2026-11-20', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '2026-11-20', fxPending: false, type: 'expense',
  categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
});
beforeEach(() => {
  resetDbForTests(`dup-${Math.random()}`);
  setClock(new Date(2026, 10, 25, 12));
  setFxFetcher(async () => ({ date: '2026-11-17', rates: {} }));
});
const FILE = csv(
  'Card Payment,Current,2026-11-02 10:00:00,2026-11-03 10:00:00,Cafe Central,-1.50,0.00,EUR,COMPLETED,98.50',
  'Card Payment,Current,2026-11-02 11:00:00,2026-11-03 11:00:00,Cafe Central,-1.50,0.00,EUR,COMPLETED,97.00',
  'Card Payment,Current,2026-11-04 10:00:00,2026-11-05 10:00:00,Livraria,-12.00,0.00,EUR,COMPLETED,85.00',
  'Card Payment,Current,2026-11-06 10:00:00,2026-11-07 10:00:00,Cafe Central,-2.00,0.00,EUR,COMPLETED,83.00',
);

describe('perguntar se transações iguais são duplicadas', () => {
  it('iguais dentro do ficheiro (mesma data e valor): perguntam, sugestão "não"', async () => {
    const d = await buildDraft({ fileName: 'a.csv', text: FILE, profile: REVOLUT_PROFILE, language: 'pt-PT' });
    const dups = dupRows(d);
    expect(dups.map((r) => r.description)).toEqual(['Cafe Central', 'Cafe Central']);
    expect(dups.every((r) => r.dupAsk?.sameInFile === 1 && r.dupAsk.txId === null)).toBe(true);
    expect(dups.every((r) => !dupSuggestion(r))).toBe(true);
    // bloqueiam a validação até haver resposta, mesmo com categoria
    const cat = await createCategory({ name: 'Cafés' });
    const withCat = setCategory(d, dups.map((r) => r.id), cat.id);
    expect(withCat.rows.filter((r) => r.dupAsk).every((r) => needsCategory(r) && !isValidatable(r))).toBe(true);
    expect(stats(withCat).blocking).toBeGreaterThanOrEqual(2);
    // responder: uma é duplicada (fica ignorada), a outra não
    const ans = answerDups(withCat, { [dups[0].id]: true, [dups[1].id]: false });
    expect(ans.rows.find((r) => r.id === dups[0].id)).toMatchObject({ included: false });
    expect(ans.rows.find((r) => r.id === dups[1].id)!.dupAsk).toBeUndefined();
    expect(isValidatable(ans.rows.find((r) => r.id === dups[1].id)!)).toBe(true);
    expect(dupRows(ans)).toEqual([]);
  });
  it('igual a uma transação já registada na mesma conta: pergunta, sugestão "sim"; noutra conta não', async () => {
    const a = await createAccount({ name: 'A' });
    const b = await createAccount({ name: 'B' });
    const m = await addTransaction(tx({ accountId: a.id, date: '2026-11-04', amount: -12, amountBase: -12, description: 'livros' }));
    const inA = await buildDraft({ fileName: 'a.csv', text: FILE, profile: REVOLUT_PROFILE, accountId: a.id, language: 'pt-PT' });
    const liv = inA.rows.find((r) => r.description === 'Livraria')!;
    expect(liv.dupAsk).toEqual({ txId: m.id, sameInFile: 0 });
    expect(dupSuggestion(liv)).toBe(true);
    const inB = await buildDraft({ fileName: 'a.csv', text: FILE, profile: REVOLUT_PROFILE, accountId: b.id, language: 'pt-PT' });
    expect(inB.rows.find((r) => r.description === 'Livraria')!.dupAsk).toBeUndefined();
  });
  it('linhas já importadas (mesmo texto) continuam a ser duplicadas automáticas, sem pergunta', async () => {
    const d0 = await buildDraft({ fileName: 'a.csv', text: FILE, profile: REVOLUT_PROFILE, language: 'pt-PT' });
    const cat = await createCategory({ name: 'X' });
    const d = setCategory(answerDups(d0, Object.fromEntries(dupRows(d0).map((r) => [r.id, false]))), d0.rows.map((r) => r.id), cat.id);
    await commitRows(d, d.rows.map((r) => r.id), reason);
    const again = await buildDraft({ fileName: 'a.csv', text: FILE, profile: REVOLUT_PROFILE, language: 'pt-PT' });
    expect(again.rows.every((r) => r.origin === 'duplicate')).toBe(true);
    expect(dupRows(again)).toEqual([]);
  });
});

describe('validar também as semelhantes', () => {
  it('semelhantes = mesmo comerciante e sentido, sem pergunta de duplicado; copia tipo e categoria', async () => {
    const d0 = await buildDraft({ fileName: 'a.csv', text: FILE, profile: REVOLUT_PROFILE, language: 'pt-PT' });
    const d = answerDups(d0, Object.fromEntries(dupRows(d0).map((r) => [r.id, false])));
    const cat = await createCategory({ name: 'Cafés' });
    const first = d.rows.find((r) => r.description === 'Cafe Central')!;
    const withCat = setCategory(d, [first.id], cat.id);
    const row = withCat.rows.find((r) => r.id === first.id)!;
    const sim = similarToValidate(withCat, row);
    expect(sim.length).toBe(2);
    expect(sim.every((r) => r.merchant === row.merchant)).toBe(true);
    const copied = copyClassification(withCat, sim.map((r) => r.id), row);
    expect(copied.rows.filter((r) => r.merchant === row.merchant).every((r) => r.categoryId === cat.id && isValidatable(r))).toBe(true);
  });
});
