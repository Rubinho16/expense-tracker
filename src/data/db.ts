import Dexie, { type Table } from 'dexie';
import type {
  Account,
  BalanceCheck,
  Category,
  CategoryRule,
  DescriptionRule,
  FxRate,
  ImportBatch,
  ImportDraft,
  ImportProfile,
  Settings,
  Transaction,
  TrashedTransaction,
} from './types';

export class AppDB extends Dexie {
  transactions!: Table<Transaction, string>;
  categories!: Table<Category, string>;
  rules!: Table<CategoryRule, string>;
  profiles!: Table<ImportProfile, string>;
  batches!: Table<ImportBatch, string>;
  fxRates!: Table<FxRate, string>;
  settings!: Table<Settings, string>;
  drafts!: Table<ImportDraft, string>;
  descriptionRules!: Table<DescriptionRule, string>;
  accounts!: Table<Account, string>;
  balanceChecks!: Table<BalanceCheck, string>;
  trash!: Table<TrashedTransaction, string>;

  constructor(name = 'expense-tracker') {
    super(name);

    // Versão 1. Para alterar o esquema: acrescentar this.version(2).stores({...}).upgrade(tx => ...)
    // e NUNCA editar as versões anteriores. Atualizar SCHEMA_VERSION e docs/data-model.md.
    this.version(1).stores({
      transactions: 'id, date, categoryId, type, importHash, importBatchId, source',
      categories: 'id, order',
      rules: 'id, &merchant, categoryId',
      profiles: 'id, headerSignature',
      batches: 'id, importedAt',
      fxRates: 'date',
      settings: 'id',
    });

    // Versão 2: rascunho persistente da importação de CSV (sobrevive a fechar a app).
    this.version(2).stores({ drafts: 'id' });

    // Versão 3: regras manuais de substituição da descrição (importação de CSV).
    this.version(3).stores({ descriptionRules: 'id, &matchKey' });

    // Versão 4: subcategorias (Category.parentId). As categorias existentes passam a principais.
    this.version(4)
      .stores({})
      .upgrade((tx) =>
        tx
          .table('categories')
          .toCollection()
          .modify((c: { parentId?: string | null }) => {
            if (c.parentId === undefined) c.parentId = null;
          }),
      );

    // Versão 5: contas. As transações existentes ficam sem conta (accountId null).
    this.version(5).stores({
      accounts: 'id, order',
      transactions: 'id, date, categoryId, type, importHash, importBatchId, source, accountId',
    });
    // Versão 6: saldos conferidos pelo utilizador (conferência de saldos por conta).
    this.version(6).stores({ balanceChecks: 'id, accountId, date' });
    // Versão 7: índice em transferPairId (encontrar a outra ponta de uma transferência sem ler tudo). Os dados não mudam.
    this.version(7).stores({
      transactions: 'id, date, categoryId, type, importHash, importBatchId, source, accountId, transferPairId',
    });
    // Versão 8: caixote do lixo (transações apagadas da lista, guardadas 60 dias). Fora do backup.
    this.version(8).stores({ trash: 'id, deletedAt' });
  }
}

export let db = new AppDB();

/** Só para testes: substitui a base por uma com outro nome. */
export function resetDbForTests(name: string): AppDB {
  db.close();
  db = new AppDB(name);
  return db;
}

