import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { normalizeMerchant, similarity } from '../src/domain/merchant';
import { classify, typeHint, CLASSIFY_CONFIG } from '../src/domain/classify';
import { learn } from '../src/domain/learning';
import { decodeCsv, detectFormat, findProfile, parseNumber, parseRows, readTable, REVOLUT_PROFILE } from '../src/import/csv';
import { detectDateFormat, parseDateTime } from '../src/import/dates';
import { buildDraft } from '../src/import/draft';
import { closeDraft, commitRows, learnFromEdit, learnFromEdits } from '../src/import/accept';
import { answerDups, dupRows, setCategory, setIncluded, setType, stats, filterRows, needsCategory, similarRows, setCounterAccount } from '../src/import/draftOps';
const notDups = (d: ImportDraft) => answerDups(d, Object.fromEntries(dupRows(d).map((r) => [r.id, false])));
import { resetDbForTests, db } from '../src/data/db';
import { createCategory, deleteDraft, getDraft, listRules, listTransactions, saveDraft, addTransaction } from '../src/data/repository';
import type { CategoryRule, DraftRow, ImportDraft } from '../src/data/types';
import { setClock } from '../src/domain/clock';
import { setFxFetcher } from '../src/domain/fx';

const fixtureBytes = new Uint8Array(readFileSync('fixtures/revolut-exemplo-testes.csv'));
// O git no Windows pode converter para CRLF: o teste normaliza e há um teste próprio para CRLF.
const fixtureText = decodeCsv(fixtureBytes).text.replace(/\r\n/g, '\n');
const reason = (r: DraftRow) => r.reason.key;

describe('normalizeMerchant (exemplos da especificação)', () => {
  it.each([
    ['Iberdrola Clientes, S.a.u', 'IBERDROLA CLIENTES'],
    ['Endesa Energia, S.a.u', 'ENDESA ENERGIA'],
    ['Xuixo Castelló', 'XUIXO CASTELLO'],
    ['Lidl 4521 Budapest', 'LIDL'],
    ['Lidl Budapest', 'LIDL'],
    ['UBER *TRIP HELP.UBER.COM', 'UBER TRIP'],
    ['Warner Bros.', 'WARNER BROS'],
    ['Mercadona', 'MERCADONA'],
    ['Senhorio Exemplo', 'SENHORIO EXEMPLO'],
    ['Top-up by *1234', 'TOP-UP BY'],
    ['Padaria Central, Lda', 'PADARIA CENTRAL'],
  ])('%s -> %s', (input, expected) => expect(normalizeMerchant(input)).toBe(expected));

  it('semelhança: idênticos = 1, diferentes baixo, quase iguais alto', () => {
    expect(similarity('LIDL', 'LIDL')).toBe(1);
    expect(similarity('MERCADONA', 'ZARA')).toBeLessThan(0.3);
    expect(similarity('MERCADONA SUPERMERCADOS', 'MERCADONA SUPERMERCADO')).toBeGreaterThanOrEqual(0.8);
  });
});

describe('typeHint', () => {
  const T = ['Topup', 'Exchange'];
  it('ignora maiúsculas (TOPUP, Topup)', () => {
    expect(typeHint('TOPUP', 500, T, true)).toMatchObject({ type: 'transfer', forced: true });
    expect(typeHint('Topup', 500, T, true)).toMatchObject({ type: 'transfer', forced: true });
    expect(typeHint('exchange', -100, T, true)).toMatchObject({ type: 'transfer', forced: true });
  });
  it('Transfer pelo sinal, Card Refund despesa, desconhecido não conhecido', () => {
    expect(typeHint('Transfer', -50, T, true).type).toBe('expense');
    expect(typeHint('Transfer', 50, T, true).type).toBe('income');
    expect(typeHint('Card Refund', 12.99, T, true)).toMatchObject({ type: 'expense', known: true });
    expect(typeHint('ATM', -20, T, true).known).toBe(false);
  });
  it('sem coluna de tipo: pelo sinal', () => expect(typeHint(null, -5, T, false).type).toBe('expense'));
});

describe('classify (tabela da secção 5.3)', () => {
  const rule = (o: Partial<CategoryRule>): CategoryRule => ({
    id: 'r', merchant: 'LIDL', categoryId: 'sup', type: 'expense', confirmations: 1, corrections: 0, lastUsedAt: '', updatedAt: '', ...o,
  });
  const hint = typeHint('Card Payment', -10, [], true);
  const run = (merchant: string, rules: CategoryRule[]) => classify({ merchant, amount: -10, hint }, rules);

  it('regra exata confirmada >= 3 e nunca corrigida: 0,95 alta', () => {
    expect(run('LIDL', [rule({ confirmations: 12 })])).toMatchObject({ confidence: 0.95, level: 'high', categoryId: 'sup' });
  });
  it('regra exata confirmada 1-2: 0,85 alta', () => {
    expect(run('LIDL', [rule({ confirmations: 2 })])).toMatchObject({ confidence: 0.85, level: 'high' });
  });
  it('regra exata com correções: 0,60 média', () => {
    expect(run('LIDL', [rule({ confirmations: 5, corrections: 1 })])).toMatchObject({ confidence: 0.6, level: 'medium', categoryId: 'sup' });
  });
  it('comerciante parecido: entre 0,65 e 0,80 média', () => {
    const r = classify({ merchant: 'MERCADONA SUPERMERCADO', amount: -3, hint }, [rule({ merchant: 'MERCADONA SUPERMERCADOS' })]);
    expect(r.level).toBe('medium');
    expect(r.confidence).toBeGreaterThanOrEqual(0.65);
    expect(r.confidence).toBeLessThanOrEqual(0.8);
    expect(r.reason.key).toBe('reason.similar');
  });
  it('só o Type do CSV (Topup/Exchange): 0,90 alta, transferência, sem categoria', () => {
    const h = typeHint('Topup', 500, ['Topup'], true);
    expect(classify({ merchant: 'TOP-UP BY', amount: 500, hint: h }, [rule({ merchant: 'TOP-UP BY' })])).toMatchObject({
      type: 'transfer', categoryId: null, confidence: 0.9, level: 'high',
    });
  });
  it('comerciante novo: baixa, sem categoria', () => {
    const r = run('XUIXO CASTELLO', [rule({})]);
    expect(r).toMatchObject({ categoryId: null, level: 'low' });
    expect(r.confidence).toBeLessThan(CLASSIFY_CONFIG.medium);
  });
  it('tipo desconhecido sem regra: baixa', () => {
    expect(classify({ merchant: 'X', amount: -5, hint: typeHint('ATM', -5, [], true) }, [])).toMatchObject({ level: 'low', categoryId: null });
  });
  it('regra com tipo transferência impõe o tipo', () => {
    expect(run('LIDL', [rule({ type: 'transfer', categoryId: null })]).type).toBe('transfer');
  });
});

describe('aprendizagem (learn)', () => {
  const mk = (): { id: () => string } => {
    let n = 0;
    return { id: () => `id${++n}` };
  };
  it('cria, confirma e corrige', () => {
    const ids = mk();
    let r = learn([{ merchant: 'LIDL', categoryId: 'sup', type: 'expense' }, { merchant: 'LIDL', categoryId: 'sup', type: 'expense' }], [], 'T', ids.id);
    expect(r.created).toBe(1);
    expect(r.upserts[0]).toMatchObject({ confirmations: 2, corrections: 0 });
    r = learn([{ merchant: 'LIDL', categoryId: 'casa', type: 'expense' }], r.upserts, 'T', ids.id);
    expect(r.created).toBe(0);
    expect(r.upserts[0]).toMatchObject({ categoryId: 'casa', confirmations: 1, corrections: 1 });
  });
  it('ignora linhas sem categoria e transferências forçadas', () => {
    const r = learn(
      [{ merchant: 'TOP-UP BY', categoryId: null, type: 'transfer', typeForced: true }, { merchant: 'X', categoryId: null, type: 'expense' }],
      [], 'T', () => 'i',
    );
    expect(r.upserts).toEqual([]);
  });
  it('guarda regra só de tipo quando o utilizador escolhe transferência', () => {
    const r = learn([{ merchant: 'PAYPAL', categoryId: null, type: 'transfer', typeTouched: true }], [], 'T', () => 'i');
    expect(r.upserts[0]).toMatchObject({ merchant: 'PAYPAL', type: 'transfer', categoryId: null });
  });
});

describe('datas e números', () => {
  it('parseDateTime', () => {
    expect(parseDateTime('2026-10-31 13:37:12', 'YYYY-MM-DD HH:mm:ss')).toEqual({ date: '2026-10-31', time: '13:37:12' });
    expect(parseDateTime('31/10/2026', 'DD/MM/YYYY')).toEqual({ date: '2026-10-31', time: null });
    expect(parseDateTime('31/02/2026', 'DD/MM/YYYY')).toBeNull();
    expect(parseDateTime('abc', 'DD/MM/YYYY')).toBeNull();
  });
  it('detectDateFormat', () => {
    expect(detectDateFormat(['31/10/2026', '01/11/2026'])).toBe('DD/MM/YYYY');
    expect(detectDateFormat(['10/31/2026'])).toBe('MM/DD/YYYY');
  });
  it('parseNumber', () => {
    expect(parseNumber('-30.52', '.')).toBe(-30.52);
    expect(parseNumber('1.234,56', ',')).toBe(1234.56);
    expect(parseNumber('1,234.56', '.')).toBe(1234.56);
    expect(parseNumber('x', '.')).toBeNull();
  });
});

describe('leitura do CSV do Revolut (fixture)', () => {
  const table = readTable(fixtureText);
  it('reconhece o perfil Revolut pelo cabeçalho', () => {
    expect(table.delimiter).toBe(',');
    expect(table.rows.length).toBe(16);
    expect(findProfile(table.headers, [])?.id).toBe('revolut');
  });
  it('tolera BOM e \\r\\n', () => {
    const bytes = new TextEncoder().encode('\uFEFF' + fixtureText.replace(/\n/g, '\r\n'));
    const t2 = readTable(decodeCsv(bytes).text);
    expect(findProfile(t2.headers, [])?.id).toBe('revolut');
    expect(parseRows(t2, REVOLUT_PROFILE).rows.length).toBe(16);
  });
  it('aceita Windows-1252', () => {
    const bytes = Uint8Array.from([0x43, 0x61, 0x66, 0xe9]); // "Café" em latin1
    expect(decodeCsv(bytes)).toEqual({ text: 'Café', encoding: 'windows-1252' });
  });
  it('campo com vírgula entre aspas é um só campo; Started Date; sem erros; cadeia de saldos sem avisos', () => {
    const res = parseRows(table, REVOLUT_PROFILE);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.rows[2].description).toBe('Endesa Energia, S.a.u');
    expect(res.rows[0].date).toBe('2026-10-31');
    expect(res.rows[0].completedDate).toBe('2026-11-01');
    expect(res.rows[7].completedDate).toBeNull(); // PENDING
  });
  it('a verificação de saldo avisa quando falta uma linha', () => {
    const lines = fixtureText.trim().split('\n');
    lines.splice(4, 1); // remove a linha "Aigues De Exemplo"
    const res = parseRows(readTable(lines.join('\n')), REVOLUT_PROFILE);
    expect(res.warnings.length).toBe(1);
    expect(res.warnings[0]).toMatchObject({ currency: 'EUR', fromDate: '2026-11-02', toDate: '2026-11-05' });
  });
  it('linhas inválidas vão para erros com o motivo', () => {
    const bad = fixtureText.trim() + '\nCard Payment,Current,data-errada,,X,-1.00,0.00,EUR,COMPLETED,1\nCard Payment,Current,2026-11-21 10:00:00,,Y,abc,0.00,EUR,COMPLETED,1\nsó,duas\n';
    const res = parseRows(readTable(bad), REVOLUT_PROFILE);
    expect(res.errors.map((e) => e.reason)).toEqual(['date', 'amount', 'columns']);
    expect(res.rows.length).toBe(16);
  });
});

describe('formato novo (deteção e mapeamento)', () => {
  const csv = 'Data;Descrição;Montante;Saldo\n31/10/2026;Continente;-12,50;100,00\n01/11/2026;Galp;-30,00;70,00\n';
  it('deteta delimitador, formato de data, separador decimal e colunas', () => {
    const d = detectFormat(csv, 'utf-8');
    expect(d.delimiter).toBe(';');
    expect(d.dateFormat).toBe('DD/MM/YYYY');
    expect(d.decimalSep).toBe(',');
    expect(d.columnMap).toMatchObject({ date: 'Data', description: 'Descrição', amount: 'Montante', balance: 'Saldo' });
    expect(findProfile(d.headers, [])).toBeNull();
  });
  it('lê com o perfil confirmado (moeda por defeito)', () => {
    const d = detectFormat(csv, 'utf-8');
    const profile = {
      ...REVOLUT_PROFILE, id: 'x', name: 'Banco X', headerSignature: 'data|descrição|montante|saldo', delimiter: ';',
      dateFormat: d.dateFormat!, decimalSep: d.decimalSep,
      columnMap: { date: 'Data', description: 'Descrição', amount: 'Montante', balance: 'Saldo' },
      options: { ignoreStates: [], transferTypes: [], feeHandling: 'ignore' as const, defaultCurrency: 'EUR' },
    };
    const res = parseRows(readTable(csv, ';'), profile);
    expect(res.rows.map((r) => [r.date, r.amount, r.currency])).toEqual([['2026-10-31', -12.5, 'EUR'], ['2026-11-01', -30, 'EUR']]);
    expect(res.warnings).toEqual([]);
    expect(findProfile(d.headers, [profile])?.id).toBe('x');
  });
});

describe('importação completa (critérios 5, 8, 9, 10, 11 e 15)', () => {
  let n = 0;
  const fx = async () => ({ date: '2026-11-17', rates: { HUF: 390 } });
  beforeEach(() => {
    resetDbForTests(`imp-${++n}`);
    setClock(new Date(2026, 10, 25, 12));
    setFxFetcher(fx);
  });
  const build = (text = fixtureText) => buildDraft({ fileName: 'revolut.csv', text, profile: REVOLUT_PROFILE, language: 'pt-PT' });
  const accept = (d: ImportDraft) => commitRows(d, d.rows.map((r) => r.id), reason);
  const find = (d: ImportDraft, desc: string) => d.rows.filter((r) => r.description === desc);

  it('critério 15: ficheiro de testes', async () => {
    const d = await build();
    const lines = d.rows.filter((r) => !r.isFee);
    expect(lines.filter((r) => r.origin === 'ok').length).toBe(14);
    expect(lines.filter((r) => r.origin === 'ignored').length).toBe(2);
    expect(d.rows.filter((r) => r.origin === 'ignored').map((r) => r.state).sort()).toEqual(['PENDING', 'REVERTED']);

    expect(lines.slice(0, 2).map((r) => r.date)).toEqual(['2026-10-31', '2026-10-31']);
    const endesa = find(d, 'Endesa Energia, S.a.u')[0];
    expect(endesa).toMatchObject({ merchant: 'ENDESA ENERGIA', type: 'expense', amount: -41.01 });
    expect(['Endesa Energia, S.a.u', 'Aigues De Exemplo', 'Senhorio Exemplo'].map((x) => find(d, x)[0].type)).toEqual(['expense', 'expense', 'expense']);
    expect(find(d, 'Top-up by *1234')[0].type).toBe('transfer');
    expect(find(d, 'Exchanged to HUF').map((r) => r.type)).toEqual(['transfer', 'transfer']);

    const fee = d.rows.filter((r) => r.isFee);
    expect(fee.length).toBe(1);
    expect(fee[0]).toMatchObject({ amount: -0.5, currency: 'EUR', type: 'expense', description: 'Comissão: Exchanged to HUF' });

    expect(find(d, 'Ikea')[0]).toMatchObject({ amount: 12.99, type: 'expense' });
    expect(find(d, 'Lidl Budapest')[0]).toMatchObject({ amount: -8450, currency: 'HUF', amountBase: -21.67, fxRateDate: '2026-11-17', fxPending: false });

    const merc = d.rows.filter((r) => r.date === '2026-11-18' && r.merchant === 'MERCADONA');
    expect(merc.length).toBe(2);
    expect(merc.every((r) => r.included)).toBe(true);
    expect(new Set(merc.map((r) => r.hash)).size).toBe(2);
    expect(d.warnings).toEqual([]);
  });

  it('ficheiro novo: tudo baixo exceto Topup/Exchange (alta, transferência)', async () => {
    const d = await build();
    const s = stats(d);
    expect(s.high).toBe(3); // Topup + 2 Exchange
    expect(s.low).toBe(s.included - 3);
    expect(s.blocking).toBe(s.low);
    expect(d.rows.filter((r) => r.included && r.level === 'low').every((r) => r.categoryId === null)).toBe(true);
  });

  it('critério 5/10: construir ou cancelar o rascunho não altera a base; o rascunho sobrevive', async () => {
    const d = await build();
    expect(await db.transactions.count()).toBe(0);
    await saveDraft(d);
    const back = await getDraft();
    expect(back?.rows.length).toBe(d.rows.length);
    expect(await db.transactions.count()).toBe(0);
    await deleteDraft();
    expect(await getDraft()).toBeUndefined();
    expect(await db.transactions.count()).toBe(0);
  });

  it('só se validam linhas classificadas: as sem categoria ficam em stand-by na importação', async () => {
    const d = await build();
    const res = await accept(d);
    // só as 3 transferências (Topup + 2 Exchange) estão prontas
    expect(res.imported).toBe(3);
    expect((await listTransactions()).every((t) => t.type === 'transfer')).toBe(true);
    expect(res.finished).toBe(false);
    expect(res.draft.rows.length).toBe(d.rows.length - 3);
    expect(res.draft.rows.filter(needsCategory).length).toBe(12);
    const saved = (await getDraft())!;
    expect(saved.rows.length).toBe(d.rows.length - 3);
    expect(saved.validated).toBe(3);
    expect(await db.rules.count()).toBe(0);
  });

  it('validar uma linha: passa para a lista geral tal como está e as outras ficam no rascunho', async () => {
    const d = await build();
    const cat = await createCategory({ name: 'Super' });
    const merc = d.rows.find((r) => r.merchant === 'MERCADONA')!;
    expect((await commitRows(d, [merc.id], reason)).imported).toBe(0); // sem categoria não valida
    expect(await db.transactions.count()).toBe(0);

    const res = await commitRows(setCategory(d, [merc.id], cat.id), [merc.id], reason);
    expect(res.imported).toBe(1);
    const txs = await listTransactions();
    expect(txs.length).toBe(1);
    expect(txs[0]).toMatchObject({ description: 'Mercadona', categoryId: cat.id, importHash: merc.hash, source: 'csv', amount: merc.amount });
    expect(res.draft.rows.find((r) => r.id === merc.id)).toBeUndefined();
    expect(res.draft.validated).toBe(1);
    expect((await getDraft())!.rows.length).toBe(d.rows.length - 1);
    expect((await listRules()).find((r) => r.merchant === 'MERCADONA')).toMatchObject({ categoryId: cat.id, confirmations: 1 });
  });

  it('validar duas vezes a mesma linha (rascunho antigo) não duplica a transação', async () => {
    const d = await build();
    const cat = await createCategory({ name: 'Super' });
    const merc = d.rows.find((r) => r.merchant === 'MERCADONA')!;
    const withCat = setCategory(d, [merc.id], cat.id);
    await commitRows(withCat, [merc.id], reason);
    const again = await commitRows(withCat, [merc.id], reason);
    expect(again).toMatchObject({ imported: 0, duplicates: 1 });
    expect(await db.transactions.count()).toBe(1);
  });

  it('várias validações usam o mesmo lote; concluir fecha as contagens e apaga o rascunho', async () => {
    const { out } = await classifyAll(await build());
    const first = out.rows.filter((r) => r.merchant === 'MERCADONA').map((r) => r.id);
    const r1 = await commitRows(out, first, reason);
    expect(r1.imported).toBe(4);
    const r2 = await commitRows(r1.draft, r1.draft.rows.map((r) => r.id), reason);
    expect(r2.imported).toBe(11);
    expect(r2.finished).toBe(false); // sobram as 2 ignoradas (PENDING e REVERTED)
    expect((await db.batches.toArray()).length).toBe(1);
    expect(new Set((await listTransactions()).map((t) => t.importBatchId)).size).toBe(1);

    const sum = await closeDraft(r2.draft);
    expect(sum).toMatchObject({ imported: 15, discarded: 2 });
    expect((await db.batches.toArray())[0].counts).toMatchObject({ total: 16, imported: 15, ignored: 2, duplicates: 0, errors: 0 });
    expect(await getDraft()).toBeUndefined();
  });

  const classifyAll = async (d0: ImportDraft) => {
    const d = notDups(d0);
    const cat = await createCategory({ name: 'Geral' });
    const sup = await createCategory({ name: 'Supermercado' });
    let out = setCategory(d, d.rows.filter(needsCategory).map((r) => r.id), cat.id);
    out = setCategory(out, out.rows.filter((r) => r.merchant === 'MERCADONA' || r.merchant === 'LIDL').map((r) => r.id), sup.id);
    return { out, cat, sup };
  };

  it('critério 9 e 11: importa, aprende, e a segunda importação marca duplicados', async () => {
    const { out, sup } = await classifyAll(await build());
    expect(stats(out).blocking).toBe(0);
    const sum = await accept(out);
    expect(sum.imported).toBe(15);
    await closeDraft(sum.draft);
    expect((await db.batches.toArray())[0].counts).toMatchObject({ imported: 15, ignored: 2, errors: 0 });
    expect((await listTransactions()).length).toBe(15);
    expect((await listTransactions()).every((t) => t.source === 'csv' && t.importHash)).toBe(true);
    expect(await getDraft()).toBeUndefined();

    // aprendizagem: MERCADONA confirmada 5x (31/10 x2, 18/11 x2) = 4; LIDL 1x
    const rules = await listRules();
    const mercadona = rules.find((r) => r.merchant === 'MERCADONA')!;
    expect(mercadona).toMatchObject({ categoryId: sup.id, confirmations: 4, corrections: 0 });
    expect(sum.rulesLearned).toBe(rules.length);

    // segunda importação do mesmo ficheiro
    const again = await build();
    const nonIgnored = again.rows.filter((r) => r.origin !== 'ignored');
    expect(nonIgnored.length).toBe(15);
    expect(nonIgnored.every((r) => r.origin === 'duplicate' && !r.included)).toBe(true);
    expect(stats(again).duplicates).toBe(15);

    // ficheiro novo com LIDL e MERCADONA: já aparecem a alta com Supermercado
    const extra =
      REVOLUT_PROFILE.headerSignature && fixtureText.split('\n')[0] + '\n' +
      'Card Payment,Current,2026-12-01 10:00:00,2026-12-02 10:00:00,Mercadona,-9.99,0.00,EUR,COMPLETED,1000.00\n' +
      'Card Payment,Current,2026-12-03 10:00:00,2026-12-04 10:00:00,Lidl 4521 Budapest,-1000.00,0.00,HUF,COMPLETED,2000.00\n' +
      'Card Payment,Current,2026-12-05 10:00:00,2026-12-06 10:00:00,Loja Nova,-5.00,0.00,EUR,COMPLETED,995.00\n';
    const next = await build(extra);
    expect(next.rows.map((r) => [r.merchant, r.level, r.categoryId])).toEqual([
      ['MERCADONA', 'high', sup.id],
      ['LIDL', 'high', sup.id],
      ['LOJA NOVA', 'low', null],
    ]);
  });

  it('critério 11: uma correção do utilizador é usada na importação seguinte', async () => {
    const { out, sup, cat } = await classifyAll(await build());
    await accept(out);
    const csv = (desc: string, h: number) =>
      fixtureText.split('\n')[0] + `\nCard Payment,Current,2027-01-0${h} 10:00:00,2027-01-0${h} 12:00:00,${desc},-9.99,0.00,EUR,COMPLETED,${900 - h}.00\n`;
    // o utilizador corrige MERCADONA para "Geral"
    const d2 = await build(csv('Mercadona', 1));
    expect(d2.rows[0].categoryId).toBe(sup.id);
    const fixed = setCategory(d2, [d2.rows[0].id], cat.id);
    const sum = await accept(fixed);
    expect(sum.rulesUpdated).toBe(1);
    const rule = (await listRules()).find((r) => r.merchant === 'MERCADONA')!;
    expect(rule).toMatchObject({ categoryId: cat.id, confirmations: 1, corrections: 1 });
    const t = (await listTransactions()).find((x) => x.date === '2027-01-01')!;
    expect(t.classification?.userCorrected).toBe(true);

    const d3 = await build(csv('Mercadona', 2));
    expect(d3.rows[0]).toMatchObject({ categoryId: cat.id, level: 'medium' }); // houve correção: média, 0,60
  });

  it('editar a categoria de uma transação CSV ensina a regra', async () => {
    const { out, sup } = await classifyAll(await build());
    await accept(out);
    await learnFromEdit('XUIXO CASTELLO', sup.id, 'expense');
    expect((await listRules()).find((r) => r.merchant === 'XUIXO CASTELLO')).toMatchObject({ categoryId: sup.id, confirmations: 1, corrections: 1 });
  });

  it('linhas ignoradas/duplicadas podem ser reincluídas; "Ignorar" tira a linha', async () => {
    const d = await build();
    const pending = d.rows.find((r) => r.state === 'PENDING')!;
    const re = setIncluded(d, [pending.id], true);
    expect(stats(re).included).toBe(stats(d).included + 1);
    expect(filterRows(re, 'ignored').length).toBe(2);
    const loja = d.rows.find((r) => r.merchant === 'XUIXO CASTELLO')!;
    expect(stats(setIncluded(d, [loja.id], false)).blocking).toBe(stats(d).blocking - 1);
  });

  it('mudar o tipo para transferência dispensa categoria; aplicar às semelhantes', async () => {
    const d = await build();
    const mercs = d.rows.filter((r) => r.merchant === 'MERCADONA');
    expect(mercs.length).toBe(4);
    expect(similarRows(d, mercs[0]).length).toBe(0); // ainda ninguém tem categoria diferente
    const sup = await createCategory({ name: 'S' });
    const one = setCategory(d, [mercs[0].id], sup.id);
    expect(similarRows(one, one.rows.find((r) => r.id === mercs[0].id)!).length).toBe(mercs.length - 1);
    const xu = d.rows.find((r) => r.merchant === 'XUIXO CASTELLO')!;
    const asTransfer = setType(d, [xu.id], 'transfer');
    expect(needsCategory(asTransfer.rows.find((r) => r.id === xu.id)!)).toBe(false);
  });

  it('possível duplicado de uma transação manual (mesmo montante, ±2 dias)', async () => {
    const m = await addTransaction({
      date: '2026-11-11', amount: -5.2, currency: 'EUR', amountBase: -5.2, fxRate: 1, fxRateDate: '2026-11-11', fxPending: false,
      type: 'expense', categoryId: null, description: 'xuixo', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null,
    });
    const d = await build();
    expect(d.rows.find((r) => r.description === 'Xuixo Castelló')!.possibleManualDuplicateId).toBe(m.id);
    expect(d.rows.filter((r) => r.possibleManualDuplicateId).length).toBe(1);
  });

  it('linhas idênticas no mesmo ficheiro (sem saldo distinto) entram as duas e voltam a ser duplicadas', async () => {
    const same =
      fixtureText.split('\n')[0] + '\n' +
      'Card Payment,Current,2026-12-01 10:00:00,,Cafe,-1.00,0.00,EUR,COMPLETED,\n' +
      'Card Payment,Current,2026-12-01 10:00:00,,Cafe,-1.00,0.00,EUR,COMPLETED,\n';
    const d = await build(same);
    expect(new Set(d.rows.map((r) => r.hash)).size).toBe(2);
    const sup = await createCategory({ name: 'C' });
    expect(dupRows(d).length).toBe(2);
    const res = await accept(setCategory(notDups(d), d.rows.map((r) => r.id), sup.id));
    expect(res.finished).toBe(true);
    expect(await getDraft()).toBeUndefined();
    expect((await build(same)).rows.every((r) => r.origin === 'duplicate')).toBe(true);
  });
});

describe('aprendizagem em lote (mudar categoria de várias)', () => {
  beforeEach(() => {
    resetDbForTests(`lote-${Math.random()}`);
  });
  it('a primeira linha corrige a regra e as seguintes contam como confirmações', async () => {
    const a = await createCategory({ name: 'A' });
    const b = await createCategory({ name: 'B' });
    await learnFromEdits([{ merchant: 'MERCADONA', categoryId: a.id, type: 'expense' }]);
    await learnFromEdits([1, 2, 3, 4].map(() => ({ merchant: 'MERCADONA', categoryId: b.id, type: 'expense' as const })));
    expect((await listRules())[0]).toMatchObject({ categoryId: b.id, confirmations: 4, corrections: 1 });
  });
  it('ignora transações sem comerciante (manuais)', async () => {
    const a = await createCategory({ name: 'A' });
    await learnFromEdits([{ merchant: null, categoryId: a.id, type: 'expense' }]);
    expect(await listRules()).toEqual([]);
  });
});

describe('outra conta na validação', () => {
  it('setCounterAccount muda só as linhas pedidas', () => {
    const d = { rows: [{ id: 'r1', counterAccountId: null }, { id: 'r2', counterAccountId: null }] } as unknown as ImportDraft;
    const next = setCounterAccount(d, ['r1'], 'acc-b');
    expect(next.rows.map((r) => r.counterAccountId)).toEqual(['acc-b', null]);
  });
});
