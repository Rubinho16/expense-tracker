/**
 * Exportação para Excel (só leitura, não serve para restaurar).
 * Folhas: Transações, Resumo (categoria × mês, em EUR) e Categorias.
 */
import writeExcelFile from 'write-excel-file/browser';
import type { Account, Category, Transaction } from '../data/types';
import { round2 } from '../domain/money';
import { rootId, treeOrder, topCategories } from '../domain/categories';
import { myBase, shareOf } from '../domain/share';

export interface XlsxLabels {
  sheetTransactions: string;
  sheetSummary: string;
  sheetCategories: string;
  date: string;
  description: string;
  merchant: string;
  category: string;
  subcategory: string;
  type: string;
  amount: string;
  currency: string;
  amountEur: string;
  rate: string;
  source: string;
  account: string;
  share: string;
  myEur: string;
  counterAccount: string;
  types: { expense: string; income: string; investment: string; transfer: string };
  sources: { manual: string; csv: string };
  noCategory: string;
  expenses: string;
  income: string;
  /** Bloco de investimento no Resumo. */
  investments: string;
  investedNet: string;
  total: string;
  note: string;
  catName: string;
  catParent: string;
  catIcon: string;
  catColor: string;
  catOrder: string;
  catCount: string;
}

type Cell = string | number | Date | null | { value: string | number | Date | null; format?: string; fontWeight?: 'bold' };

const MONEY = '#,##0.00';
const DATE = 'dd/mm/yyyy';
const head = (value: string): Cell => ({ value, fontWeight: 'bold' });
const money = (value: number, bold = false): Cell => ({ value, format: MONEY, ...(bold ? { fontWeight: 'bold' as const } : {}) });

/** Data "YYYY-MM-DD" como Date à meia-noite UTC, para a data no Excel não mudar com o fuso horário. */
export function isoToExcelDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export interface SummaryTable {
  months: string[];
  /** Uma linha por categoria; `null` = sem categoria. */
  rows: { categoryId: string | null; byMonth: Record<string, number>; total: number }[];
  byMonth: Record<string, number>;
  total: number;
}

/**
 * Soma em EUR por categoria × mês das transações de um tipo (pelo mês de `date`).
 * Despesas saem como valor positivo gasto (os reembolsos abatem). `sign` = -1 para despesas, 1 para receitas.
 */
export function summarize(
  txs: Transaction[],
  type: 'expense' | 'income',
  months: string[],
  categoryOrder: (string | null)[],
  groupOf: (categoryId: string | null) => string | null = (id) => id,
): SummaryTable {
  const sign = type === 'expense' ? -1 : 1;
  const grid = new Map<string | null, Record<string, number>>();
  for (const t of txs) {
    if (t.type !== type) continue;
    const m = t.date.slice(0, 7);
    const g = groupOf(t.categoryId);
    const row = grid.get(g) ?? {};
    row[m] = (row[m] ?? 0) + sign * myBase(t); // a parte do utilizador
    grid.set(g, row);
  }
  const rows = categoryOrder
    .filter((id) => grid.has(id))
    .map((id) => {
      const byMonth: Record<string, number> = {};
      let total = 0;
      for (const m of months) {
        const v = round2(grid.get(id)![m] ?? 0);
        byMonth[m] = v;
        total += v;
      }
      return { categoryId: id, byMonth, total: round2(total) };
    });
  const byMonth: Record<string, number> = {};
  for (const m of months) byMonth[m] = round2(rows.reduce((s, r) => s + r.byMonth[m], 0));
  return { months, rows, byMonth, total: round2(rows.reduce((s, r) => s + r.total, 0)) };
}

export function monthsOf(txs: Transaction[]): string[] {
  return [...new Set(txs.filter((t) => t.type !== 'transfer').map((t) => t.date.slice(0, 7)))].sort();
}

export async function buildXlsx(input: { transactions: Transaction[]; categories: Category[]; accounts?: Account[]; labels: XlsxLabels }): Promise<Uint8Array> {
  const { transactions, categories, labels: L } = input;
  const accName = new Map((input.accounts ?? []).map((a) => [a.id, a.name]));
  const byId = new Map(categories.map((c) => [c.id, c]));
  const nameOf = (id: string | null) => (id ? (byId.get(id)?.name ?? '') : L.noCategory);
  const root = (id: string | null) => rootId(byId, id);
  /** Subcategoria (vazia se a transação estiver na categoria principal). */
  const subOf = (id: string | null) => (id && byId.get(id)?.parentId ? (byId.get(id)?.name ?? '') : '');

  // Folha 1: Transações (datas e montantes como valores reais; cabeçalho fixo e filtros ativos)
  const sorted = [...transactions].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const txData: Cell[][] = [
    [L.date, L.description, L.merchant, L.category, L.subcategory, L.type, L.amount, L.currency, L.amountEur, L.rate, L.source, L.account, L.share, L.myEur, L.counterAccount].map(head),
    ...sorted.map((t): Cell[] => [
      { value: isoToExcelDate(t.date), format: DATE },
      t.description,
      t.merchant,
      nameOf(root(t.categoryId)),
      subOf(t.categoryId),
      L.types[t.type],
      money(t.amount),
      t.currency,
      money(t.amountBase),
      { value: t.fxRate, format: '0.0000' },
      L.sources[t.source],
      t.accountId ? (accName.get(t.accountId) ?? '') : '',
      { value: shareOf(t), format: '0%' },
      money(myBase(t)),
      t.counterAccountId ? (accName.get(t.counterAccountId) ?? '') : '',
    ]),
  ];

  // Folha 2: Resumo
  const months = monthsOf(transactions);
  const order: (string | null)[] = [...topCategories(categories).map((c) => c.id), null];
  const block = (title: string, table: SummaryTable): Cell[][] => [
    [head(title)],
    [head(L.category), ...table.months.map(head), head(L.total)],
    ...table.rows.map((r): Cell[] => [nameOf(r.categoryId), ...table.months.map((m) => money(r.byMonth[m])), money(r.total, true)]),
    [head(L.total), ...table.months.map((m) => money(table.byMonth[m], true)), money(table.total, true)],
    [null],
  ];
  const summaryData: Cell[][] = [
    ...block(L.expenses, summarize(transactions, 'expense', months, order, root)),
    ...block(L.income, summarize(transactions, 'income', months, order, root)),
    // Investimento: contribuições menos resgates, por mês
    ...(() => {
      const inv = transactions.filter((t) => t.type === 'investment');
      if (!inv.length) return [] as Cell[][];
      const per = months.map((m) => round2(inv.filter((t) => t.date.startsWith(m)).reduce((s, t) => s - myBase(t), 0)));
      return [
        [head(L.investments)],
        [head(''), ...months.map(head), head(L.total)],
        [L.investedNet, ...per.map((v) => money(v)), money(round2(per.reduce((a, b) => a + b, 0)), true)],
        [null],
      ] as Cell[][];
    })(),
    [L.note],
  ];

  // Folha 3: Categorias
  const counts = new Map<string | null, number>();
  for (const t of transactions) counts.set(t.categoryId, (counts.get(t.categoryId) ?? 0) + 1);
  const catData: Cell[][] = [
    [L.catName, L.catParent, L.catIcon, L.catColor, L.catOrder, L.catCount].map(head),
    ...treeOrder(categories).map((c): Cell[] => [c.name, c.parentId ? nameOf(c.parentId) : '', c.icon, c.color, c.order + 1, counts.get(c.id) ?? 0]),
  ];

  const widths = (...w: number[]) => w.map((width) => ({ width }));
  // Com dados em matriz, o filtro precisa do intervalo explícito (cabeçalho + linhas).
  const filterRange = (data: Cell[][], cols: number) => ({ from: { row: 1, column: 1 }, to: { row: data.length, column: cols } });
  const file = writeExcelFile([
    {
      sheet: L.sheetTransactions,
      data: txData as never,
      columns: widths(12, 34, 24, 18, 18, 14, 14, 9, 14, 10, 10, 18, 8, 14, 18),
      stickyRowsCount: 1,
      autoFilter: filterRange(txData, 15),
    },
    { sheet: L.sheetSummary, data: summaryData as never, columns: widths(24, ...months.map(() => 13), 14), stickyRowsCount: 0 },
    { sheet: L.sheetCategories, data: catData as never, columns: widths(24, 22, 8, 10, 8, 13), stickyRowsCount: 1, autoFilter: filterRange(catData, 6) },
  ] as never);
  return new Uint8Array(await file.toArrayBuffer());
}
