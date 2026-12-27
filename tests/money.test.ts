import { describe, expect, it } from 'vitest';
import { formatMoney } from '../src/domain/money';

/** O Intl usa espaços especiais (sem quebra); para comparar, passam a espaços normais. */
const fmt = (n: number, locale: string, short = false) => formatMoney(n, 'EUR', locale, short).replace(/[\u00a0\u202f]/g, ' ');

describe('formatMoney curto (balões da Análise)', () => {
  it('sem cêntimos até 9 999', () => {
    expect(fmt(1234.56, 'pt-PT', true)).toMatch(/^1 ?235 €$/);
    expect(fmt(-87.4, 'pt-PT', true)).toBe('-87 €');
    expect(fmt(1234.56, 'en', true)).toBe('€1,235');
  });
  it('a partir de 10 000: formato compacto', () => {
    expect(fmt(12345, 'pt-PT', true)).toMatch(/^12,3 mil €$/);
    expect(fmt(12345, 'en', true)).toBe('€12.3K');
  });
  it('o formato normal mantém os cêntimos', () => {
    expect(fmt(1234.56, 'en')).toBe('€1,234.56');
  });
});
