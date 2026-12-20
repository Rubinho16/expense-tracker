/**
 * Modelo de dados: contrato entre o Módulo 1 (Registo) e o Módulo 2 (Análise).
 * Documentado em docs/data-model.md. Alterações aqui exigem nova versão de esquema + migração.
 */

export type ISODate = string; // YYYY-MM-DD
export type ISODateTime = string; // 2026-11-20T21:30:00.000Z
export type TxType = 'expense' | 'income' | 'transfer';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface Classification {
  confidence: number; // 0..1
  level: ConfidenceLevel;
  reason: string;
  userCorrected: boolean;
}

export interface Transaction {
  id: string;
  date: ISODate;
  /** Na moeda original. Negativo = despesa, positivo = entrada (ou reembolso). */
  amount: number;
  currency: string; // ISO 4217
  /** Em EUR. */
  amountBase: number;
  fxRate: number;
  fxRateDate: ISODate;
  fxPending: boolean;
  type: TxType;
  categoryId: string | null;
  description: string;
  merchant: string | null;
  source: 'manual' | 'csv';
  importBatchId: string | null;
  importHash: string | null;
  classification: Classification | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Category {
  id: string;
  name: string;
  icon: string; // emoji
  color: string; // #rrggbb
  order: number;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface CategoryRule {
  id: string;
  merchant: string; // normalizado, único
  categoryId: string | null;
  type: TxType;
  confirmations: number;
  corrections: number;
  lastUsedAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface ImportProfile {
  id: string;
  name: string;
  headerSignature: string;
  delimiter: string;
  encoding: string;
  dateFormat: string;
  decimalSep: '.' | ',';
  columnMap: {
    date: string;
    startedDate?: string;
    amount: string;
    fee?: string;
    currency: string;
    description: string;
    type?: string;
    state?: string;
    balance?: string;
  };
  options: {
    ignoreStates: string[];
    transferTypes: string[];
    feeHandling: 'separate-expense' | 'ignore';
  };
  updatedAt: ISODateTime;
}

export interface ImportBatch {
  id: string;
  fileName: string;
  profileId: string;
  importedAt: ISODateTime;
  counts: { total: number; imported: number; duplicates: number; ignored: number; errors: number };
}

export interface FxRate {
  /** Data pedida (chave da cache). */
  date: ISODate;
  /** Data real da taxa do BCE (pode ser anterior, em fins de semana e feriados). */
  ecbDate?: ISODate;
  base: 'EUR';
  rates: Record<string, number>;
}

export type Language = 'pt-PT' | 'en';

export interface Settings {
  /** Chave de armazenamento: sempre 'main' (registo único). */
  id: 'main';
  language: Language;
  baseCurrency: 'EUR';
  schemaVersion: number;
  lastBackupAt: ISODateTime | null;
  backupReminderEnabled: boolean;
  /** true depois de o utilizador concluir (ou ignorar) o ecrã de primeiro arranque. */
  onboardingDone: boolean;
}

export const SCHEMA_VERSION = 1;

