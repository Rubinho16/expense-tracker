/** Arredonda a 2 casas, simétrico nos negativos (-16,665 -> -16,67, como 16,665 -> 16,67). */
export function round2(n: number): number {
  const r = Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
  return n < 0 ? -r : r;
}

/**
 * Lê um montante escrito pelo utilizador. Aceita vírgula ou ponto como separador decimal.
 * Se houver os dois, o último é o decimal e o outro é separador de milhares ("1.234,56" e "1,234.56").
 * Devolve null se não for um número válido.
 */
export function parseAmount(input: string): number | null {
  const s = input.trim().replace(/[\s\u00a0]/g, '');
  if (!s || !/^[0-9.,]+$/.test(s)) return null;
  const dec = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  const norm = dec === -1 ? s : s.slice(0, dec).replace(/[.,]/g, '') + '.' + s.slice(dec + 1);
  if (!/^\d*\.?\d*$/.test(norm) || norm === '.') return null;
  const n = Number(norm);
  return Number.isFinite(n) ? round2(n) : null;
}

export function formatMoney(amount: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function formatDay(iso: string, locale: string, todayIso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const showYear = String(y) !== todayIso.slice(0, 4);
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(showYear ? { year: 'numeric' as const } : {}),
  }).format(new Date(y, m - 1, d));
}
