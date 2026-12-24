import { describe, expect, it } from 'vitest';
import { EMOJI_CHOICES, suggestEmoji, suggestSubEmoji, suggestUniqueEmoji } from '../src/domain/emoji';

describe('emoji sugerido sem repetir', () => {
  it('devolve o sugerido quando está livre', () => {
    expect(suggestUniqueEmoji('Supermercado', [])).toBe('🛒');
    expect(suggestUniqueEmoji('Supermercado', ['🍽'])).toBe('🛒');
  });
  it('se o sugerido já está em uso, escolhe outro livre', () => {
    const e = suggestUniqueEmoji('Supermercado', ['🛒'])!;
    expect(e).not.toBe('🛒');
    expect(EMOJI_CHOICES).toContain(e);
  });
  it('nome sem sugestão: um emoji livre (nunca o 🏷 genérico)', () => {
    expect(suggestEmoji('Xyzzy')).toBeNull();
    const a = suggestUniqueEmoji('Xyzzy', [])!;
    const b = suggestUniqueEmoji('Plugh', [a])!;
    expect(a).not.toBe('🏷');
    expect(b).not.toBe(a);
  });
  it('várias categorias seguidas ficam todas com ícones diferentes', () => {
    const used: string[] = [];
    for (const n of ['Seguro casa', 'Seguro carro', 'Utilities', 'Impostos', 'Banco', 'Comissões', 'Juros', 'Outros', 'Misc', 'Geral']) {
      const e = suggestUniqueEmoji(n, used)!;
      expect(used).not.toContain(e);
      used.push(e);
    }
    expect(new Set(used).size).toBe(10);
  });
  it('só devolve null quando já não há nenhum livre', () => {
    expect(suggestUniqueEmoji('Qualquer', EMOJI_CHOICES)).toBeNull();
  });
});

describe('emoji das subcategorias', () => {
  it('pode ser o da principal, mas não o de outra categoria', () => {
    // sem sugestão: herda o da principal
    expect(suggestSubEmoji('Xyzzy', ['🏠'], '🏠')).toBe('🏠');
    // sugestão livre: usa-a
    expect(suggestSubEmoji('Renda', ['🏠'], '🏠')).toBe('🔑');
    // sugestão igual à da principal: aceita
    expect(suggestSubEmoji('Casa grande', ['🏠'], '🏠')).toBe('🏠');
    // sugestão já usada por outra categoria: fica o da principal
    expect(suggestSubEmoji('Renda', ['🏠', '🔑'], '🏠')).toBe('🏠');
  });
});
