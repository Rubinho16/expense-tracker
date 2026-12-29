/**
 * Modelo de dados: contrato entre o Módulo 1 (Registo) e o Módulo 2 (Análise).
 * Documentado em docs/data-model.md. Alterações aqui exigem nova versão de esquema + migração.
 */

export type ISODate = string; // YYYY-MM-DD
export type ISODateTime = string; // 2026-11-20T21:30:00.000Z
/**
 * expense: despesa (reembolsos com sinal +) · income: receita
 * investment: dinheiro posto numa corretora (−) ou retirado de lá (+) · transfer: entre contas do utilizador, câmbios
 */
export type TxType = 'expense' | 'income' | 'investment' | 'transfer';
export const TX_TYPES: TxType[] = ['expense', 'income', 'investment', 'transfer'];
/** Só despesas e receitas têm categoria. */
export const usesCategory = (type: TxType): boolean => type === 'expense' || type === 'income';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface Classification {
  confidence: number; // 0..1
  level: ConfidenceLevel;
  reason: string;
  userCorrected: boolean;
}

export interface Transaction {
  id: string;
  /** Conta a que pertence. null (ou ausente) = sem conta. */
  accountId?: string | null;
  /**
   * Parte do utilizador, de 0 a 1 (ausente = 1). `amount`/`amountBase` são o total que o banco mostra;
   * o valor do utilizador é `amountBase × share` (ver src/domain/share.ts).
   */
  share?: number;
  /** A outra conta numa transferência ou investimento (origem de uma entrada, destino de uma saída). */
  counterAccountId?: string | null;
  /** Liga as duas pontas de uma transferência entre contas do utilizador (o mesmo id nas duas). */
  transferPairId?: string | null;
  date: ISODate;
  /** Só CSV: data de conclusão no banco (pode ser o dia seguinte ou null se ainda pendente). */
  completedDate?: ISODate | null;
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
  /** Só CSV: descrição original, quando foi substituída por uma regra de descrição ou à mão na validação. */
  originalDescription?: string | null;
  merchant: string | null;
  source: 'manual' | 'csv';
  importBatchId: string | null;
  importHash: string | null;
  classification: Classification | null;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

/**
 * Saldo de uma conta conferido pelo utilizador (o que o banco mostra), na moeda da conta.
 * Cada conferência fica guardada: é o ponto de partida para a seguinte (ver src/domain/balance.ts).
 */
export interface BalanceCheck {
  id: string;
  accountId: string;
  date: ISODate;
  balance: number;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}
/** Transação apagada da lista (caixote do lixo). Guardada 60 dias; não conta em nada nem entra no backup. */
export interface TrashedTransaction {
  /** O mesmo id da transação. */
  id: string;
  deletedAt: ISODateTime;
  tx: Transaction;
}

/** Conta criada pelo utilizador (banco, conta partilhada, corretora…). A app não cria contas sozinha. */
export interface Account {
  id: string;
  name: string;
  icon: string;
  color: string;
  currency: string;
  /** Parte do utilizador, de 0 a 1 (1 = conta só dele). */
  share: number;
  /** O que é o dinheiro que entra: receita, transferência de outra conta, ou perguntar na importação. */
  incomingAs: 'income' | 'transfer' | 'ask';
  /** Lembrete de conferir o saldo, em dias (0 = desligado; ausente = 7). */
  balanceReminderDays?: number;
  /** "Lembrar amanhã": o lembrete do saldo fica escondido até esta data. */
  balanceSnoozedUntil?: ISODate | null;
  /** Nome curto para a lista de transações (ex.: "Casal"). Ausente = derivado do nome. */
  shortName?: string;
  /** Conta de corretora (destino dos investimentos). */
  isInvestment: boolean;
  order: number;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Category {
  id: string;
  name: string;
  /** Categoria principal, se esta for uma subcategoria (só um nível). null = categoria principal. */
  parentId: string | null;
  icon: string; // emoji
  color: string; // #rrggbb
  /** Ordem entre irmãs (categorias principais entre si; subcategorias dentro da mesma principal). */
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

/** Regra manual: na importação de CSV, a descrição `match` é substituída por `replacement`. */
export interface DescriptionRule {
  id: string;
  /** Descrição original, tal como o utilizador a escreveu. */
  match: string;
  /** Chave de comparação (sem acentos, maiúsculas, espaços normalizados). Única. */
  matchKey: string;
  replacement: string;
  createdAt: ISODateTime;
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
  /** Os valores de columnMap são nomes de colunas do cabeçalho do CSV. */
  columnMap: {
    /** Coluna da data da transação (no Revolut: "Started Date"). */
    date: string;
    /** Coluna da data de conclusão, só guardada em `Transaction.completedDate`. */
    completedDate?: string;
    amount: string;
    fee?: string;
    /** Vazio se o CSV não tiver moeda: usa options.defaultCurrency. */
    currency?: string;
    description: string;
    type?: string;
    state?: string;
    balance?: string;
    /** Nome da categoria (comparado sem distinguir maiúsculas nem acentos). */
    category?: string;
    subcategory?: string;
  };
  options: {
    ignoreStates: string[];
    transferTypes: string[];
    feeHandling: 'separate-expense' | 'ignore';
    defaultCurrency?: string;
    /**
     * Como ler a coluna Tipo. 'revolut': tipos do Revolut (Card Payment, Topup…).
     * 'app': Despesa/Receita/Transferência/Reembolso (e débito/crédito); o sinal do montante é acertado pelo tipo.
     */
    typeValues?: 'revolut' | 'app';
  };
  /** Última conta para onde se importou com este formato (sugestão). */
  lastAccountId?: string | null;
  updatedAt: ISODateTime;
}

export interface ImportBatch {
  id: string;
  accountId?: string | null;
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
  /** Última conta usada no registo manual. */
  lastManualAccountId?: string | null;
  /** O utilizador escondeu o convite para criar contas. */
  accountsIntroDismissed?: boolean;
  /** Metas de poupança por ano, em EUR (Análise): { "2027": 7000 }. Pode-se definir já a do ano seguinte. */
  savingsGoals?: Record<string, number>;
  /** Antigo: uma só meta, da primeira versão (dezembro de 2026). Só é lido para passar a `savingsGoals`. */
  savingsGoal?: number | null;
  /** A meta está ligada (botão 🎯 na Análise). */
  savingsGoalOn?: boolean;
}

/* ───────────── Rascunho de importação (não faz parte do backup) ───────────── */

export interface DraftReason {
  /** Chave i18n (reason.*). */
  key: string;
  params?: Record<string, string | number>;
  /** Para mostrar o nome da categoria no motivo. */
  categoryId?: string | null;
}

export interface DraftRow {
  id: string;
  /** Número da linha de dados no ficheiro (1 = primeira depois do cabeçalho). */
  line: number;
  /** Descrição do CSV, se a descrição foi substituída (por regra ou à mão). */
  originalDescription?: string;
  /** Regra de descrição que renomeou a linha (ausente se foi renomeada à mão). */
  descriptionRuleId?: string;
  /** Como a linha foi detetada. `included` é a escolha atual do utilizador. */
  origin: 'ok' | 'ignored' | 'duplicate';
  included: boolean;
  isFee: boolean;
  date: ISODate;
  completedDate: ISODate | null;
  description: string;
  merchant: string;
  amount: number;
  fee: number;
  currency: string;
  amountBase: number;
  fxRate: number;
  fxRateDate: ISODate;
  fxPending: boolean;
  typeRaw: string | null;
  state: string | null;
  type: TxType;
  typeForced: boolean;
  typeTouched: boolean;
  categoryId: string | null;
  /** Categoria sugerida originalmente pelo motor (para detetar correções). */
  suggestedCategoryId: string | null;
  confidence: number;
  level: ConfidenceLevel;
  reason: DraftReason;
  hash: string;
  /** Transação já registada com o mesmo montante e data a ±2 dias (só manuais, ou todas: ver ImportDraft.duplicateScope). */
  possibleManualDuplicateId: string | null;
  /** Parte do utilizador nesta linha (vem da conta). */
  share?: number;
  /** Dinheiro que entra numa conta com incomingAs = 'ask': o utilizador tem de dizer se é receita ou transferência. */
  incomingAsk?: boolean;
  /** Origem de uma transferência que entra (resposta à pergunta). */
  counterAccountId?: string | null;
  /** Transação já registada noutra conta que parece ser a outra ponta desta transferência (sugestão). */
  pairSuggestion?: { txId: string; accountId: string };
  /**
   * Mesma data, montante e moeda que uma transação já registada nesta conta (txId) ou que outras linhas
   * deste ficheiro (sameInFile). Fica por validar até o utilizador dizer se é duplicada.
   */
  dupAsk?: { txId: string | null; sameInFile: number };
  /** Confirmado: ao validar, liga-se a esta transação. */
  pairWith?: string;
  /** Valor da coluna Tipo do ficheiro que a app não conhece: o utilizador tem de dizer o que significa. */
  typeRawUnknown?: string;
  /** Categoria indicada no ficheiro que ainda não existe na app (fica por resolver até ser criada). */
  fileCategory?: { name: string; sub: string | null };
}

export interface DraftError {
  line: number;
  reason: 'columns' | 'date' | 'amount' | 'currency';
  raw: string;
}

export interface BalanceWarning {
  currency: string;
  fromLine: number;
  toLine: number;
  fromDate: ISODate;
  toDate: ISODate;
}

export interface ImportDraft {
  /** Só existe um rascunho de cada vez. */
  id: 'current';
  fileName: string;
  profileId: string;
  profile: ImportProfile;
  createdAt: ISODateTime;
  totalLines: number;
  rows: DraftRow[];
  errors: DraftError[];
  warnings: BalanceWarning[];
  /** Lote criado na primeira validação (as transações validadas ficam ligadas a ele). */
  batchId?: string;
  /** Quantas linhas já foram validadas e passaram para a lista geral. */
  validated?: number;
  /** Regras novas aprendidas até agora, nesta importação. */
  rulesLearned?: number;
  /** Com que transações se procuram possíveis duplicados: só as manuais (Revolut) ou todas (outros ficheiros). */
  duplicateScope?: 'manual' | 'all';
  /** Conta para onde se está a importar (null = sem conta). */
  accountId?: string | null;
  /** Linhas do ficheiro que já existem noutra conta (provavelmente a conta errada). */
  otherAccountMatches?: { accountId: string | null; count: number }[];
}

export const SCHEMA_VERSION = 8;

