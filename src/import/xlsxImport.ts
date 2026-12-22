/**
 * Importação de Excel (.xlsx): o modelo da app ou outro Excel com cabeçalhos parecidos.
 * As colunas são reconhecidas pelo nome (português ou inglês, sem distinguir maiúsculas nem acentos).
 * O resultado é uma tabela de texto normalizada (datas ISO, ponto decimal) que segue o mesmo caminho do CSV.
 */
import readExcelFile from 'read-excel-file/universal-single-thread';
import type { ImportProfile } from '../data/types';
import { nowIso } from '../domain/clock';
import type { RawTable } from './csv';
import { DATE_FORMATS, parseDateTime } from './dates';

type ColKey = 'date' | 'description' | 'amount' | 'currency' | 'category' | 'subcategory' | 'type';

const ALIASES: Record<ColKey, string[]> = {
  date: ['data', 'date', 'dia', 'data da transacao', 'data mov', 'data movimento'],
  description: ['descricao', 'description', 'descritivo', 'detalhe', 'comerciante', 'merchant', 'nome'],
  amount: ['montante', 'amount', 'valor', 'quantia', 'importe'],
  currency: ['moeda', 'currency', 'divisa'],
  category: ['categoria', 'category'],
  subcategory: ['subcategoria', 'sub-categoria', 'sub categoria', 'subcategory'],
  type: ['tipo', 'type'],
};

const key = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export function isXlsx(bytes: Uint8Array, fileName: string): boolean {
  return /\.xlsx$/i.test(fileName) || (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04);
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const isoUtc = (d: Date) => `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;

/** Célula de data: Date do Excel, número de série do Excel, ou texto (dd/mm/aaaa primeiro). */
export function excelDate(v: unknown): string {
  if (v instanceof Date && !isNaN(v.getTime())) return isoUtc(v);
  if (typeof v === 'number' && v > 20000 && v < 80000) return isoUtc(new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000));
  const s = String(v ?? '').trim();
  for (const f of DATE_FORMATS) {
    const d = parseDateTime(s, f);
    if (d) return d.date;
  }
  return s; // inválida: o parser reporta o erro com a linha
}

/** Célula de montante: número, ou texto como "12,50 €", "-1.234,56", "(12.50)". */
export function excelAmount(v: unknown): string {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  let s = String(v ?? '').replace(/[\s\u00a0€$£]|EUR|USD|GBP|HUF/gi, '');
  let neg = false;
  if (/^\(.*\)$/.test(s)) {
    neg = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    neg = !neg;
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    neg = !neg;
    s = s.slice(0, -1);
  } else if (s.startsWith('+')) s = s.slice(1);
  if (!/^[0-9.,]+$/.test(s)) return String(v ?? '').trim();
  const dec = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  // "1.234" ou "1,234" com 3 casas no fim: separador de milhares
  const looksThousands = dec > 0 && s.slice(0, dec) !== '0' && s.length - dec - 1 === 3 && (s.match(/[.,]/g) ?? []).length === 1;
  const norm = dec === -1 || looksThousands ? s.replace(/[.,]/g, '') : s.slice(0, dec).replace(/[.,]/g, '') + '.' + s.slice(dec + 1);
  return (neg ? '-' : '') + norm;
}

const cellText = (v: unknown) => (v instanceof Date ? isoUtc(v) : v === null || v === undefined ? '' : String(v).trim());

export type XlsxReadResult = { ok: true; table: RawTable; profile: ImportProfile; sheet: string } | { ok: false; reason: 'not-template' | 'empty' };

export async function readXlsxTable(bytes: Uint8Array, fileName: string): Promise<XlsxReadResult> {
  const sheets = (await readExcelFile(bytes)) as { sheet: string; data: unknown[][] }[];

  const columnsOf = (header: unknown[]) => {
    const found: Partial<Record<ColKey, number>> = {};
    header.forEach((h, i) => {
      const k = key(cellText(h));
      for (const col of Object.keys(ALIASES) as ColKey[]) if (found[col] === undefined && ALIASES[col].includes(k)) found[col] = i;
    });
    return found;
  };
  const preferred = ['transacoes', 'transactions'];
  const candidates = [...sheets].sort((a, b) => Number(preferred.includes(key(b.sheet))) - Number(preferred.includes(key(a.sheet))));
  for (const s of candidates) {
    const first = s.data.findIndex((r) => r.some((c) => cellText(c) !== ''));
    if (first < 0) continue;
    const cols = columnsOf(s.data[first]);
    if (cols.date === undefined || cols.description === undefined || cols.amount === undefined) continue;

    const order = (Object.keys(ALIASES) as ColKey[]).filter((c) => cols[c] !== undefined);
    const headers = order.map((c) => cellText(s.data[first][cols[c]!]));
    const rows = s.data
      .slice(first + 1)
      .filter((r) => r.some((c) => cellText(c) !== ''))
      .map((r) =>
        order.map((c) => {
          const v = r[cols[c]!];
          if (c === 'date') return excelDate(v);
          if (c === 'amount') return excelAmount(v);
          return cellText(v);
        }),
      );
    if (!rows.length) return { ok: false, reason: 'empty' };

    const name = (c: ColKey) => (cols[c] !== undefined ? headers[order.indexOf(c)] : undefined);
    const profile: ImportProfile = {
      id: 'xlsx-template',
      name: fileName.replace(/\.[^.]+$/, '') || 'Excel',
      headerSignature: headers.map((h) => h.toLowerCase()).join('|'),
      delimiter: ',',
      encoding: 'xlsx',
      dateFormat: 'YYYY-MM-DD',
      decimalSep: '.',
      columnMap: {
        date: name('date')!,
        description: name('description')!,
        amount: name('amount')!,
        currency: name('currency'),
        category: name('category'),
        subcategory: name('subcategory'),
        type: name('type'),
      },
      options: { ignoreStates: [], transferTypes: [], feeHandling: 'ignore', defaultCurrency: 'EUR', typeValues: 'app' },
      updatedAt: nowIso(),
    };
    return { ok: true, table: { delimiter: ',', headers, rows }, profile, sheet: s.sheet };
  }
  return { ok: false, reason: 'not-template' };
}
