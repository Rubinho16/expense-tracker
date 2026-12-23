import { t } from '../i18n';
import type { XlsxLabels } from '../export/xlsx';

export function xlsxLabels(): XlsxLabels {
  return {
    sheetTransactions: t('x.sheetTransactions'),
    sheetSummary: t('x.sheetSummary'),
    sheetCategories: t('x.sheetCategories'),
    date: t('x.date'),
    description: t('x.description'),
    merchant: t('x.merchant'),
    category: t('x.category'),
    subcategory: t('x.subcategory'),
    type: t('x.type'),
    amount: t('x.amount'),
    currency: t('x.currency'),
    amountEur: t('x.amountEur'),
    rate: t('x.rate'),
    source: t('x.source'),
    account: t('x.account'),
    share: t('x.share'),
    myEur: t('x.myEur'),
    types: { expense: t('type.expense'), income: t('type.income'), investment: t('type.investment'), transfer: t('type.transfer') },
    sources: { manual: t('x.manual'), csv: t('x.csv') },
    noCategory: t('common.noCategory'),
    expenses: t('x.expenses'),
    income: t('x.income'),
    investments: t('x.investments'),
    investedNet: t('x.investedNet'),
    total: t('x.total'),
    note: t('x.note'),
    catName: t('x.catName'),
    catParent: t('x.catParent'),
    catIcon: t('x.catIcon'),
    catColor: t('x.catColor'),
    catOrder: t('x.catOrder'),
    catCount: t('x.catCount'),
  };
}
