import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetDbForTests, db } from '../src/data/db';
import {
  createCategory, deleteDescriptionRule, listDescriptionRules, listImportedDescriptions, listRules, listTransactions,
  saveDescriptionRule, upsertDescriptionRule,
} from '../src/data/repository';
import type { DraftRow } from '../src/data/types';
import { descKey, findDescriptionRule } from '../src/domain/descriptionRules';
import { setClock } from '../src/domain/clock';
import { setFxFetcher } from '../src/domain/fx';
import { decodeCsv, REVOLUT_PROFILE } from '../src/import/csv';
import { buildDraft } from '../src/import/draft';
import { applyDescriptionRules, csvDescription, renameRows, sameDescriptionRows, setCategory } from '../src/import/draftOps';
import { commitRows } from '../src/import/accept';

const fixture = decodeCsv(new Uint8Array(readFileSync('fixtures/revolut-exemplo-testes.csv'))).text.replace(/\r\n/g, '\n');
const reason = (r: DraftRow) => r.reason.key;
const build = (text = fixture) => buildDraft({ fileName: 'r.csv', text, profile: REVOLUT_PROFILE, language: 'pt-PT' });

beforeEach(() => {
  resetDbForTests(`dr-${Math.random()}`);
  setClock(new Date(2026, 10, 25, 12));
  setFxFetcher(async () => ({ date: '2026-11-17', rates: { HUF: 390 } }));
});

describe('comparação de descrições', () => {
  it('ignora maiúsculas, acentos e espaços a mais', () => {
    expect(descKey('  Xuixo   Castelló ')).toBe('XUIXO CASTELLO');
    expect(descKey('xuixo castello')).toBe(descKey('Xuixo Castelló'));
  });
  it('findDescriptionRule', () => {
    const rules = [{ id: '1', match: 'Senhorio Exemplo', matchKey: 'SENHORIO EXEMPLO', replacement: 'Renda', createdAt: '', updatedAt: '' }];
    expect(findDescriptionRule('senhorio  exemplo', rules)?.replacement).toBe('Renda');
    expect(findDescriptionRule('Senhorio', rules)).toBeNull();
  });
});

describe('repositório', () => {
  it('upsert cria e, para a mesma descrição, atualiza', async () => {
    const a = await upsertDescriptionRule('Senhorio Exemplo', 'Renda');
    const b = await upsertDescriptionRule('SENHORIO exemplo', 'Renda da casa');
    expect(b.id).toBe(a.id);
    expect(await listDescriptionRules()).toMatchObject([{ match: 'Senhorio Exemplo', replacement: 'Renda da casa' }]);
  });
  it('validações: campos vazios, texto igual e regra duplicada', async () => {
    await expect(saveDescriptionRule({ match: ' ', replacement: 'x' })).rejects.toMatchObject({ code: 'EMPTY_NAME' });
    await expect(saveDescriptionRule({ match: 'X', replacement: 'X' })).rejects.toMatchObject({ code: 'SAME_TEXT' });
    const r = await saveDescriptionRule({ match: 'Ikea', replacement: 'IKEA Móveis' });
    await expect(saveDescriptionRule({ match: 'IKEA', replacement: 'Outra' })).rejects.toMatchObject({ code: 'DUPLICATE_NAME' });
    // editar a própria regra é permitido
    await expect(saveDescriptionRule({ id: r.id, match: 'ikea', replacement: 'Ikea Lisboa' })).resolves.toMatchObject({ id: r.id, replacement: 'Ikea Lisboa' });
    await deleteDescriptionRule(r.id);
    expect(await listDescriptionRules()).toEqual([]);
  });
});

describe('importação com regras de descrição', () => {
  it('a regra substitui a descrição e o comerciante; o original fica guardado', async () => {
    await upsertDescriptionRule('Senhorio Exemplo', 'Renda');
    const d = await build();
    const row = d.rows.find((r) => r.originalDescription === 'Senhorio Exemplo')!;
    expect(row).toMatchObject({ description: 'Renda', merchant: 'RENDA', amount: -950 });
    expect(row.descriptionRuleId).toBeTruthy();
    expect(d.rows.some((r) => r.description === 'Senhorio Exemplo')).toBe(false);
  });

  it('comissões acompanham a descrição nova', async () => {
    await upsertDescriptionRule('Exchanged to HUF', 'Câmbio para HUF');
    const d = await build();
    expect(d.rows.filter((r) => !r.isFee && r.originalDescription === 'Exchanged to HUF').map((r) => r.description)).toEqual(['Câmbio para HUF', 'Câmbio para HUF']);
    expect(d.rows.find((r) => r.isFee)!.description).toBe('Comissão: Câmbio para HUF');
  });

  it('a sugestão de categoria usa o comerciante novo (regras aprendidas)', async () => {
    const casa = await createCategory({ name: 'Casa' });
    await db.rules.add({ id: 'r', merchant: 'RENDA', categoryId: casa.id, type: 'expense', confirmations: 5, corrections: 0, lastUsedAt: '', updatedAt: '' });
    await upsertDescriptionRule('Senhorio Exemplo', 'Renda');
    const row = (await build()).rows.find((r) => r.description === 'Renda')!;
    expect(row).toMatchObject({ categoryId: casa.id, level: 'high' });
  });

  it('validar grava a descrição nova (e a original); reimportar continua a detetar duplicados', async () => {
    const casa = await createCategory({ name: 'Casa' });
    await upsertDescriptionRule('Senhorio Exemplo', 'Renda');
    const d = await build();
    const row = d.rows.find((r) => r.description === 'Renda')!;
    await commitRows(setCategory(d, [row.id], casa.id), [row.id], reason);
    const tx = (await listTransactions())[0];
    expect(tx).toMatchObject({ description: 'Renda', originalDescription: 'Senhorio Exemplo', merchant: 'RENDA', categoryId: casa.id });
    expect((await listRules()).find((r) => r.merchant === 'RENDA')?.categoryId).toBe(casa.id);
    expect(await listImportedDescriptions()).toEqual(['Senhorio Exemplo']);
    // o hash usa o texto original do CSV: a mesma linha volta como duplicada
    const again = await build();
    expect(again.rows.find((r) => r.description === 'Renda')!.origin).toBe('duplicate');
  });
});

describe('renomear na validação', () => {
  it('renomeia, recalcula a sugestão e respeita categorias escolhidas à mão', async () => {
    const sup = await createCategory({ name: 'Super' });
    const cafe = await createCategory({ name: 'Café' });
    const catRules = [{ id: 'r', merchant: 'PADARIA XUIXO', categoryId: cafe.id, type: 'expense' as const, confirmations: 3, corrections: 0, lastUsedAt: '', updatedAt: '' }];
    const d = await build();
    const xu = d.rows.find((r) => r.description === 'Xuixo Castelló')!;
    const renamed = renameRows(d, [xu.id], 'Padaria Xuixo', catRules);
    expect(renamed.rows.find((r) => r.id === xu.id)).toMatchObject({
      description: 'Padaria Xuixo', originalDescription: 'Xuixo Castelló', merchant: 'PADARIA XUIXO', categoryId: cafe.id, level: 'high',
    });
    expect(renamed.rows.find((r) => r.id === xu.id)!.descriptionRuleId).toBeUndefined();

    // com categoria escolhida à mão, a categoria mantém-se
    const manual = setCategory(d, [xu.id], sup.id);
    expect(renameRows(manual, [xu.id], 'Padaria Xuixo', catRules).rows.find((r) => r.id === xu.id)!.categoryId).toBe(sup.id);

    // repor o original
    const back = renameRows(renamed, [xu.id], 'Xuixo Castelló', catRules);
    expect(back.rows.find((r) => r.id === xu.id)!.originalDescription).toBeUndefined();
  });

  it('sameDescriptionRows encontra as outras linhas com o mesmo texto do CSV', async () => {
    const d = await build();
    const merc = d.rows.filter((r) => r.description === 'Mercadona');
    expect(sameDescriptionRows(d, merc[0]).length).toBe(3);
    const renamed = renameRows(d, [merc[0].id], 'Supermercado Mercadona', []);
    expect(csvDescription(renamed.rows.find((r) => r.id === merc[0].id)!)).toBe('Mercadona');
    expect(sameDescriptionRows(renamed, renamed.rows.find((r) => r.id === merc[0].id)!).length).toBe(3);
  });

  it('applyDescriptionRules: aplica regras novas às linhas por validar, mas não mexe nas renomeadas à mão', async () => {
    const d = await build();
    const xu = d.rows.find((r) => r.description === 'Xuixo Castelló')!;
    const handRenamed = renameRows(d, [xu.id], 'Pastelaria', []);
    const rule = await upsertDescriptionRule('Mercadona', 'Mercadona Supermercado');
    const rule2 = await upsertDescriptionRule('Xuixo Castelló', 'Outro nome');
    const out = applyDescriptionRules(handRenamed, [rule, rule2], []);
    expect(out.rows.filter((r) => r.originalDescription === 'Mercadona').every((r) => r.description === 'Mercadona Supermercado')).toBe(true);
    expect(out.rows.find((r) => r.id === xu.id)!.description).toBe('Pastelaria');
    // sem mudanças devolve o mesmo objeto
    expect(applyDescriptionRules(out, [rule, rule2], [])).toBe(out);
    // se a regra mudar, as linhas renomeadas por ela atualizam
    const changed = await upsertDescriptionRule('Mercadona', 'Merca');
    expect(applyDescriptionRules(out, [changed], []).rows.filter((r) => r.originalDescription === 'Mercadona').every((r) => r.description === 'Merca')).toBe(true);
  });
});
