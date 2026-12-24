import { describe, expect, it } from 'vitest';
import { buildDescIndex, suggestDescriptions } from '../src/domain/descSuggest';

const tx = (description: string, date = '2026-11-01') => ({ description, date });

describe('sugestões de descrição', () => {
  const index = buildDescIndex([
    tx('Jantar com a Ana', '2026-11-01'),
    tx('Jantar com a Ana', '2026-11-05'),
    tx('Jantar fora', '2026-11-10'),
    tx('Ginásio', '2026-11-02'),
    tx('Gin tónico', '2026-11-03'),
    tx('Pão', '2026-11-04'),
    tx(''),
  ]);
  it('começam pelas mesmas letras; as mais usadas primeiro', () => {
    expect(suggestDescriptions(index, 'Ja')).toEqual(['Jantar com a Ana', 'Jantar fora']);
    expect(suggestDescriptions(index, 'jantar f')).toEqual(['Jantar fora']);
  });
  it('sem distinguir maiúsculas nem acentos', () => {
    expect(suggestDescriptions(index, 'GINA')).toEqual(['Ginásio']);
    expect(suggestDescriptions(index, 'pao')).toEqual([]); // já é igual: nada a sugerir
    expect(suggestDescriptions(index, 'pa')).toEqual(['Pão']);
  });
  it('em empate, as mais recentes primeiro', () => {
    expect(suggestDescriptions(index, 'gin')).toEqual(['Gin tónico', 'Ginásio']);
  });
  it('só pelo início (não no meio) e nada com o campo vazio', () => {
    expect(suggestDescriptions(index, 'Ana')).toEqual([]);
    expect(suggestDescriptions(index, '   ')).toEqual([]);
  });
  it('limite de sugestões e escrita da mais recente', () => {
    const many = buildDescIndex(Array.from({ length: 9 }, (_, i) => tx(`Café ${i}`)).concat([tx('café 0', '2026-12-01')]));
    expect(suggestDescriptions(many, 'caf')).toHaveLength(5);
    expect(suggestDescriptions(many, 'caf')[0]).toBe('café 0');
  });
});
