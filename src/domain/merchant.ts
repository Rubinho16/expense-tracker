/**
 * Normalização de comerciantes: "Lidl 4521 Budapest" -> "LIDL".
 * As listas abaixo são configuráveis aqui e cobrem os casos comuns; não pretendem ser exaustivas.
 */

/** Sufixos societários (comparados sem pontos nem vírgulas). */
const CORPORATE = new Set([
  'SA', 'SAU', 'SL', 'SLU', 'SRL', 'LDA', 'LTDA', 'GMBH', 'KFT', 'ZRT', 'LTD', 'LLC', 'INC', 'CORP',
  'BV', 'AG', 'SAS', 'SARL', 'SPA', 'OY', 'PLC', 'ZOO',
]);

/** Cidades e países que aparecem como sufixo (só são removidos quando sobra pelo menos uma palavra). */
const PLACE_SUFFIX = new Set([
  'BUDAPEST', 'LISBOA', 'LISBON', 'PORTO', 'MADRID', 'BARCELONA', 'LONDON', 'PARIS', 'BERLIN', 'VIENNA', 'WIEN',
  'PRAGUE', 'ROMA', 'ROME', 'AMSTERDAM', 'DUBLIN', 'WARSAW', 'WARSZAWA',
  'ES', 'PT', 'HU', 'GB', 'UK', 'FR', 'DE', 'IT', 'NL', 'IE', 'US', 'AT', 'CZ', 'PL', 'CH', 'BE',
]);

const stripDots = (s: string) => s.replace(/[.,]/g, '');

export function normalizeMerchant(description: string): string {
  const upper = description
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  let tokens = upper.split(/\s+/).filter(Boolean);

  // 1. sufixos societários e cidades/países no fim
  const dropTail = (set: Set<string>) => {
    while (tokens.length > 1 && set.has(stripDots(tokens[tokens.length - 1]))) tokens.pop();
  };
  dropTail(CORPORATE);
  dropTail(PLACE_SUFFIX);
  dropTail(CORPORATE);

  // 2. pontuação, asteriscos e domínios (HELP.UBER.COM)
  tokens = tokens
    .join(' ')
    .replace(/[*,;:/\\()#+_]/g, ' ')
    .split(/\s+/)
    .filter((tk) => tk && !/^[A-Z0-9-]+(\.[A-Z0-9-]+)+$/.test(tk));

  // 3. referências numéricas: corta no primeiro token com dígitos (loja nº + cidade); se começar por dígitos, remove-os
  const firstDigit = tokens.findIndex((tk) => /\d/.test(tk));
  if (firstDigit > 0) tokens = tokens.slice(0, firstDigit);
  else if (firstDigit === 0) tokens = tokens.filter((tk) => !/\d/.test(tk));

  // 4. pontos soltos ("BROS.") e espaços
  const out = tokens
    .map((tk) => tk.replace(/^[.\-]+|[.\-]+$/g, ''))
    .filter(Boolean)
    .join(' ')
    .trim();
  return out || upper.replace(/\s+/g, ' ').trim();
}

/* ───────────── Semelhança ───────────── */

function trigrams(s: string): Set<string> {
  const p = `  ${s} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  return out;
}

function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return (2 * inter) / (a.size + b.size);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Semelhança 0..1 entre dois comerciantes normalizados: o maior entre trigramas (Dice) e tokens (Jaccard). */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const tokens = (s: string) => new Set(s.split(' ').filter(Boolean));
  return Math.max(dice(trigrams(a), trigrams(b)), jaccard(tokens(a), tokens(b)));
}
