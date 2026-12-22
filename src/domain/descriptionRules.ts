import type { DescriptionRule } from '../data/types';

/** Chave de comparação: sem acentos, maiúsculas, espaços normalizados. "Xuixo  Castelló" -> "XUIXO CASTELLO". */
export function descKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function findDescriptionRule(description: string, rules: DescriptionRule[]): DescriptionRule | null {
  const k = descKey(description);
  return rules.find((r) => r.matchKey === k) ?? null;
}
