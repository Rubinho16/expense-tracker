/**
 * Sugestões de descrição: ao escrever, propõe descrições já usadas que começam pelas mesmas letras
 * (sem distinguir maiúsculas nem acentos). As mais usadas primeiro e, em empate, as mais recentes.
 */
export interface DescEntry {
  text: string;
  key: string;
  count: number;
  last: string;
}

export const descKey = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Índice das descrições usadas (uma entrada por descrição, com a escrita da mais recente). */
export function buildDescIndex(txs: { description: string; date: string }[]): DescEntry[] {
  const m = new Map<string, DescEntry>();
  for (const tx of txs) {
    const text = (tx.description ?? '').trim();
    if (!text) continue;
    const key = descKey(text);
    const cur = m.get(key);
    if (!cur) m.set(key, { text, key, count: 1, last: tx.date });
    else {
      cur.count++;
      if (tx.date > cur.last) {
        cur.last = tx.date;
        cur.text = text;
      }
    }
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last) || a.text.localeCompare(b.text));
}

/** Até `limit` descrições que começam pelo que já está escrito (nada, se estiver vazio ou já for igual). */
export function suggestDescriptions(index: DescEntry[], input: string, limit = 5): string[] {
  const q = descKey(input);
  if (!q) return [];
  const out: string[] = [];
  for (const e of index) {
    if (e.key !== q && e.key.startsWith(q)) out.push(e.text);
    if (out.length >= limit) break;
  }
  return out;
}
