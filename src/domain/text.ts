/** Funções de texto partilhadas. Funções puras. */

/** Tira os acentos: "Castelló" -> "Castello". */
export const stripAccents = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Chave para comparar textos: sem acentos, minúsculas e espaços normalizados. "  Café  Lisboa" -> "cafe lisboa". */
export const foldKey = (s: string): string => stripAccents(s).toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/** 7 -> "07" */
export const pad2 = (n: number): string => String(n).padStart(2, '0');
