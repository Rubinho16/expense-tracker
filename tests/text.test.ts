import { describe, expect, it } from 'vitest';
import { daysApart, toLocalIsoDate } from '../src/domain/clock';
import { foldKey, pad2, stripAccents } from '../src/domain/text';

describe('funções de texto partilhadas', () => {
  it('stripAccents tira os acentos e mantém o resto', () => {
    expect(stripAccents('Castelló Ação Über')).toBe('Castello Acao Uber');
  });
  it('foldKey: sem acentos, minúsculas, espaços normalizados', () => {
    expect(foldKey('  Café   LISBOA ')).toBe('cafe lisboa');
  });
  it('pad2', () => {
    expect([pad2(7), pad2(12)]).toEqual(['07', '12']);
  });
  it('daysApart e toLocalIsoDate', () => {
    expect(daysApart('2026-11-01', '2026-11-03')).toBe(2);
    expect(daysApart('2026-11-03', '2026-11-01')).toBe(2);
    expect(toLocalIsoDate(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});
