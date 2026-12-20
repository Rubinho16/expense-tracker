/**
 * Moedas com taxa de câmbio do BCE (a lista da API Frankfurter). Só estas podem ser usadas,
 * porque sem taxa não há equivalente em EUR.
 */
export const CURRENCIES = [
  'EUR', 'HUF', 'USD', 'GBP', 'AUD', 'BGN', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'HKD', 'IDR', 'ILS',
  'INR', 'ISK', 'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'ZAR',
] as const;

export const FREQUENT_CURRENCIES = ['EUR', 'HUF'];

export function currencyName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'currency' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function searchCurrencies(query: string, locale: string): string[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...CURRENCIES];
  return CURRENCIES.filter((c) => c.toLowerCase().includes(q) || currencyName(c, locale).toLocaleLowerCase().includes(q));
}
