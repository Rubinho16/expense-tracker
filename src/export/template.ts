/** Modelo de importação (Excel): folha Transações vazia, Categorias com os nomes exatos, e Como preencher. */
import writeExcelFile from 'write-excel-file/browser';
import type { Category } from '../data/types';
import { childrenOf, topCategories } from '../domain/categories';

export interface TemplateLabels {
  sheetTransactions: string;
  sheetCategories: string;
  sheetHelp: string;
  date: string;
  description: string;
  amount: string;
  currency: string;
  category: string;
  subcategory: string;
  type: string;
  help: string[];
}

export const templateFileName = (lang: string) => (lang === 'en' ? 'expense-tracker-import-template.xlsx' : 'expense-tracker-modelo-importacao.xlsx');

type Cell = string | null | { value: string; fontWeight?: 'bold' };

export async function buildTemplateXlsx(categories: Category[], L: TemplateLabels): Promise<Uint8Array> {
  const head = (value: string): Cell => ({ value, fontWeight: 'bold' });

  const txData: Cell[][] = [[L.date, L.description, L.amount, L.currency, L.category, L.subcategory, L.type].map(head)];

  const catData: Cell[][] = [[head(L.category), head(L.subcategory)]];
  for (const top of topCategories(categories)) {
    catData.push([top.name, null]);
    for (const sub of childrenOf(categories, top.id)) catData.push([top.name, sub.name]);
  }

  const helpData: Cell[][] = L.help.map((line, i) => [i === 0 ? head(line) : line]);

  const widths = (...w: number[]) => w.map((width) => ({ width }));
  const file = writeExcelFile([
    { sheet: L.sheetTransactions, data: txData as never, columns: widths(12, 36, 12, 8, 20, 20, 14), stickyRowsCount: 1 },
    { sheet: L.sheetCategories, data: catData as never, columns: widths(24, 24), stickyRowsCount: 1 },
    { sheet: L.sheetHelp, data: helpData as never, columns: widths(110) },
  ] as never);
  return new Uint8Array(await file.toArrayBuffer());
}
