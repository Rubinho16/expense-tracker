import Papa from 'papaparse';
import type { BalanceWarning, DraftError, ImportProfile, TxType } from '../data/types';
import { round2 } from '../domain/money';
import { detectDateFormat, parseDateTime } from './dates';

/* ───────────── Descodificação ───────────── */

/** UTF-8 (com ou sem BOM), UTF-16 com BOM, ou Windows-1252 se o UTF-8 for inválido. */
export function decodeCsv(bytes: Uint8Array): { text: string; encoding: string } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'utf-16le' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'utf-16be' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: text.replace(/^\uFEFF/, ''), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}

/* ───────────── Cabeçalho e perfis ───────────── */

export const normalizeHeaders = (headers: string[]): string[] => headers.map((h) => h.replace(/^\uFEFF/, '').trim());

export const headerSignature = (headers: string[]): string =>
  normalizeHeaders(headers).map((h) => h.toLowerCase()).join('|');

export const REVOLUT_PROFILE: ImportProfile = {
  id: 'revolut',
  name: 'Revolut',
  headerSignature: 'type|product|started date|completed date|description|amount|fee|currency|state|balance',
  delimiter: ',',
  encoding: 'utf-8',
  dateFormat: 'YYYY-MM-DD HH:mm:ss',
  decimalSep: '.',
  columnMap: {
    date: 'Started Date',
    completedDate: 'Completed Date',
    amount: 'Amount',
    fee: 'Fee',
    currency: 'Currency',
    description: 'Description',
    type: 'Type',
    state: 'State',
    balance: 'Balance',
  },
  options: {
    ignoreStates: ['PENDING', 'REVERTED', 'DECLINED', 'FAILED'],
    transferTypes: ['Topup', 'Exchange'],
    feeHandling: 'separate-expense',
  },
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export const BUILTIN_PROFILES: ImportProfile[] = [REVOLUT_PROFILE];

const noAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Reconhece o perfil pelo cabeçalho (sem distinguir maiúsculas nem acentos). */
export function findProfile(headers: string[], saved: ImportProfile[]): ImportProfile | null {
  const sig = noAccents(headerSignature(headers));
  return [...BUILTIN_PROFILES, ...saved].find((p) => noAccents(p.headerSignature) === sig) ?? null;
}

/** Tipo genérico (modo 'app'): português e inglês, sem distinguir maiúsculas nem acentos. */
export function appTypeOf(raw: string): TxType | 'refund' | 'divest' | null {
  const k = noAccents(raw).trim().toLowerCase();
  if (!k) return null;
  // Investimentos: primeiro os resgates (dinheiro que volta da corretora), depois as contribuições.
  if (/^(resgate|desinvest|divest|venda de (acoes|etf)|investment withdrawal|levantamento de investimento)/.test(k)) return 'divest';
  if (/^(invest|etf|acoes|accoes|stock|shares|crypto|cripto|bitcoin|corretora|broker|brokerage)/.test(k)) return 'investment';
  if (/^(despesa|gasto|expense|outcome|outgo|outflow|spend|cost|debito|debit|saida|pagamento|payment|compra|purchase|levantamento|withdraw)/.test(k)) return 'expense';
  if (/^(reembolso|devolucao|refund|cashback)/.test(k)) return 'refund';
  if (/^(receita|rendimento|income|inflow|incoming|earning|revenue|salario|salary|credito|credit|entrada|deposit|deposito)/.test(k)) return 'income';
  if (/^(transferencia|transfer|movimento interno|internal)/.test(k)) return 'transfer';
  return null; // desconhecido: a janela de validação pergunta o que significa
}

/* ───────────── Leitura genérica ───────────── */

export interface RawTable {
  delimiter: string;
  headers: string[];
  /** Linhas de dados (sem o cabeçalho). */
  rows: string[][];
}

export function readTable(text: string, delimiter?: string): RawTable {
  const res = Papa.parse<string[]>(text.replace(/\r\n?/g, '\n'), {
    newline: '\n',
    delimiter: delimiter ?? '',
    delimitersToGuess: [',', ';', '\t', '|'],
    skipEmptyLines: 'greedy',
  });
  const all = res.data;
  const headers = normalizeHeaders(all[0] ?? []);
  return { delimiter: res.meta.delimiter, headers, rows: all.slice(1) };
}

/* ───────────── Deteção de um formato novo ───────────── */

const GUESS: Record<keyof ImportProfile['columnMap'], RegExp> = {
  date: /^(started date|date|data|data valor|data mov|data operação|data operacao|booking date|transaction date)/i,
  completedDate: /^(completed date|data conclus)/i,
  amount: /^(amount|montante|valor|importe|quantia)/i,
  fee: /^(fee|comiss|taxa)/i,
  currency: /^(currency|moeda|divisa)/i,
  description: /^(description|descri|detalhe|concepto|merchant|payee|beneficiar)/i,
  type: /^(type|tipo)/i,
  state: /^(state|status|estado)/i,
  balance: /^(balance|saldo)/i,
  subcategory: /^(sub.?categor)/i,
  category: /^(categor)/i,
};

export interface Detection {
  delimiter: string;
  encoding: string;
  headers: string[];
  preview: string[][];
  dateFormat: string | null;
  decimalSep: '.' | ',';
  columnMap: Partial<ImportProfile['columnMap']>;
}

export function detectFormat(text: string, encoding: string): Detection {
  const table = readTable(text);
  const columnMap: Partial<ImportProfile['columnMap']> = {};
  for (const h of table.headers) {
    for (const k of Object.keys(GUESS) as (keyof typeof GUESS)[]) {
      if (!columnMap[k] && GUESS[k].test(h)) {
        columnMap[k] = h;
        break;
      }
    }
  }
  const col = (name?: string) => (name ? table.headers.indexOf(name) : -1);
  const sample = (name?: string) => {
    const i = col(name);
    return i < 0 ? [] : table.rows.slice(0, 20).map((r) => r[i] ?? '');
  };
  const amounts = sample(columnMap.amount);
  const comma = amounts.some((a) => /\d,\d{1,2}\s*$/.test(a));
  const dot = amounts.some((a) => /\d\.\d{1,2}\s*$/.test(a));
  return {
    delimiter: table.delimiter,
    encoding,
    headers: table.headers,
    preview: table.rows.slice(0, 5),
    dateFormat: detectDateFormat(sample(columnMap.date)),
    decimalSep: comma && !dot ? ',' : '.',
    columnMap,
  };
}

/* ───────────── Interpretação das linhas ───────────── */

export interface ParsedRow {
  line: number;
  /** "YYYY-MM-DD HH:mm:ss" (ou só a data se o CSV não tem hora). */
  startedAt: string;
  date: string;
  completedDate: string | null;
  description: string;
  amount: number;
  fee: number;
  currency: string;
  typeRaw: string | null;
  state: string | null;
  balance: number | null;
  /** Texto para o hash de duplicados, tal como vem no CSV. */
  hashKey: string;
  categoryName?: string | null;
  subcategoryName?: string | null;
  /** Tipo indicado no ficheiro (modo 'app'). */
  typeExplicit?: TxType | null;
  /** Valor da coluna Tipo que a app não conhece (modo 'app'). */
  typeUnknown?: string | null;
}

export function parseNumber(raw: string, decimalSep: '.' | ','): number | null {
  let s = raw.trim().replace(/[\s\u00a0]/g, '');
  if (!s) return null;
  s = decimalSep === '.' ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  if (!/^[+-]?\d*\.?\d+$/.test(s) && !/^[+-]?\d+\.?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export interface ParseResult {
  rows: ParsedRow[];
  errors: DraftError[];
  warnings: BalanceWarning[];
  totalLines: number;
}

export function parseRows(table: RawTable, profile: ImportProfile): ParseResult {
  const cm = profile.columnMap;
  const idx = (name?: string) => (name ? table.headers.findIndex((h) => h.toLowerCase() === name.toLowerCase()) : -1);
  const iDate = idx(cm.date);
  const iCompleted = idx(cm.completedDate);
  const iAmount = idx(cm.amount);
  const iFee = idx(cm.fee);
  const iCurrency = idx(cm.currency);
  const iDesc = idx(cm.description);
  const iType = idx(cm.type);
  const iState = idx(cm.state);
  const iBalance = idx(cm.balance);
  const iCategory = idx(cm.category);
  const iSub = idx(cm.subcategory);
  const appTypes = profile.options.typeValues === 'app';

  const rows: ParsedRow[] = [];
  const errors: DraftError[] = [];

  table.rows.forEach((r, n) => {
    const line = n + 1;
    const raw = r.join(table.delimiter);
    const cell = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
    if (r.length !== table.headers.length || iDate < 0 || iAmount < 0 || iDesc < 0) {
      errors.push({ line, reason: 'columns', raw });
      return;
    }
    const d = parseDateTime(cell(iDate), profile.dateFormat);
    if (!d) return void errors.push({ line, reason: 'date', raw });
    let amount = parseNumber(cell(iAmount), profile.decimalSep);
    if (amount === null) return void errors.push({ line, reason: 'amount', raw });
    const currency = ((iCurrency >= 0 ? cell(iCurrency) : '') || (profile.options.defaultCurrency ?? '')).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) return void errors.push({ line, reason: 'currency', raw });
    const feeRaw = cell(iFee);
    const fee = feeRaw ? (parseNumber(feeRaw, profile.decimalSep) ?? 0) : 0;
    const balRaw = cell(iBalance);
    const balance = balRaw ? parseNumber(balRaw, profile.decimalSep) : null;
    const done = iCompleted >= 0 && cell(iCompleted) ? parseDateTime(cell(iCompleted), profile.dateFormat) : null;
    // Modo 'app': o tipo do ficheiro decide o sinal (despesas podem vir em positivo).
    let typeExplicit: TxType | null = null;
    let typeUnknown: string | null = null;
    if (appTypes && iType >= 0) {
      const k = appTypeOf(cell(iType));
      if (k === null && cell(iType)) typeUnknown = cell(iType);
      if (k === 'expense') {
        amount = -Math.abs(amount);
        typeExplicit = 'expense';
      } else if (k === 'refund') {
        amount = Math.abs(amount);
        typeExplicit = 'expense';
      } else if (k === 'income') {
        amount = Math.abs(amount);
        typeExplicit = 'income';
      } else if (k === 'investment') {
        amount = -Math.abs(amount);
        typeExplicit = 'investment';
      } else if (k === 'divest') {
        amount = Math.abs(amount);
        typeExplicit = 'investment';
      } else if (k === 'transfer') typeExplicit = 'transfer';
    }

    rows.push({
      line,
      startedAt: d.time ? `${d.date} ${d.time}` : d.date,
      date: d.date,
      completedDate: done?.date ?? null,
      description: cell(iDesc),
      amount,
      fee,
      currency,
      typeRaw: iType >= 0 && !appTypes ? cell(iType) : null,
      categoryName: iCategory >= 0 ? cell(iCategory) || null : null,
      subcategoryName: iSub >= 0 ? cell(iSub) || null : null,
      typeExplicit,
      typeUnknown,
      state: iState >= 0 ? cell(iState).toUpperCase() : null,
      balance,
      hashKey: [cell(iDate), cell(iAmount), feeRaw, currency, cell(iDesc), balRaw].join('|'),
    });
  });

  return { rows, errors, warnings: iBalance >= 0 ? checkBalanceChain(rows, profile) : [], totalLines: table.rows.length };
}

/**
 * Verifica, por moeda, que saldo anterior + Amount - Fee = saldo. Só usa linhas COMPLETED com saldo.
 * Se falhar, é provável que falte uma linha entre as duas.
 */
export function checkBalanceChain(rows: ParsedRow[], profile: ImportProfile): BalanceWarning[] {
  const ignored = new Set(profile.options.ignoreStates.map((s) => s.toUpperCase()));
  const prev = new Map<string, ParsedRow>();
  const out: BalanceWarning[] = [];
  for (const r of rows) {
    if (r.balance === null || (r.state && ignored.has(r.state))) continue;
    const p = prev.get(r.currency);
    if (p && Math.abs(round2(p.balance! + r.amount - r.fee) - r.balance) > 0.011) {
      out.push({ currency: r.currency, fromLine: p.line, toLine: r.line, fromDate: p.date, toDate: r.date });
    }
    prev.set(r.currency, r);
  }
  return out;
}
