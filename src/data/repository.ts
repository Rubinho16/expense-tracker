/**
 * Camada de acesso aos dados. O Módulo 2 (Análise) deve ler SÓ através destas funções.
 * Nenhum componente de UI fala diretamente com o Dexie.
 */
import { db } from './db';
import { nowIso } from '../domain/clock';
import { descKey } from '../domain/descriptionRules';
import { retypePatch } from '../domain/manualTx';
import {
  SCHEMA_VERSION,
  type Category,
  type Account,
  type BalanceCheck,
  type CategoryRule,
  type DescriptionRule,
  type FxRate,
  type ImportBatch,
  type ImportDraft,
  type ImportProfile,
  type ISODate,
  type Language,
  type Settings,
  type Transaction,
  type TrashedTransaction,
  type TxType,
} from './types';

export const newId = (): string => crypto.randomUUID();

export class RepoError extends Error {
  constructor(public code: 'EMPTY_NAME' | 'DUPLICATE_NAME' | 'NOT_FOUND' | 'INVALID_TARGET' | 'INVALID_PARENT' | 'SAME_TEXT' | 'INVALID', message?: string) {
    super(message ?? code);
    this.name = 'RepoError';
  }
}

/* ───────────── Transações ───────────── */

export interface TransactionQuery {
  from?: ISODate; // inclusive
  to?: ISODate; // inclusive
  /** Use null para "sem categoria". */
  categoryIds?: (string | null)[];
  type?: TxType;
  /** Use null para "sem conta". */
  accountIds?: (string | null)[];
}

/** Mais recentes primeiro (data desc, depois criação desc). */
export async function listTransactions(q: TransactionQuery = {}): Promise<Transaction[]> {
  let rows: Transaction[];
  if (q.from || q.to) {
    rows = await db.transactions
      .where('date')
      .between(q.from ?? '0000-00-00', q.to ?? '9999-99-99', true, true)
      .toArray();
  } else {
    rows = await db.transactions.toArray();
  }
  if (q.type) rows = rows.filter((t) => t.type === q.type);
  if (q.categoryIds) {
    const set = new Set(q.categoryIds);
    rows = rows.filter((t) => set.has(t.categoryId));
  }
  if (q.accountIds) {
    const set = new Set(q.accountIds);
    rows = rows.filter((t) => set.has(t.accountId ?? null));
  }
  return rows.sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date)));
}

export const getTransaction = (id: string) => db.transactions.get(id);

export type NewTransaction = Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'> & Partial<Pick<Transaction, 'id'>>;

export async function addTransaction(input: NewTransaction): Promise<Transaction> {
  const ts = nowIso();
  const tx: Transaction = { ...input, id: input.id ?? newId(), createdAt: ts, updatedAt: ts };
  await db.transactions.add(tx);
  return tx;
}

export async function updateTransaction(id: string, patch: Partial<Omit<Transaction, 'id' | 'createdAt'>>): Promise<Transaction> {
  const cur = await db.transactions.get(id);
  if (!cur) throw new RepoError('NOT_FOUND');
  const next: Transaction = { ...cur, ...patch, id, updatedAt: nowIso() };
  await db.transactions.put(next);
  return next;
}

/** Apaga uma transação. Se estava ligada a outra ponta de uma transferência, a outra fica desligada. */
export async function deleteTransaction(id: string): Promise<void> {
  await deleteTransactions([id]);
}

/**
 * Muda a categoria de várias transações (atómico). Devolve as versões anteriores das que mudaram
 * (para "Desfazer"). Marca a classificação como corrigida pelo utilizador.
 */
export async function setTransactionsCategory(ids: string[], categoryId: string | null): Promise<Transaction[]> {
  return db.transaction('rw', db.transactions, async () => {
    const found = await db.transactions.bulkGet(ids);
    const ts = nowIso();
    const before: Transaction[] = [];
    for (const tx of found) {
      if (!tx || tx.categoryId === categoryId) continue;
      before.push(tx);
      await db.transactions.put({
        ...tx,
        categoryId,
        updatedAt: ts,
        classification: tx.classification ? { ...tx.classification, userCorrected: true } : tx.classification,
      });
    }
    return before;
  });
}

/** Muda o tipo de várias transações (atómico). Devolve as versões anteriores das que mudaram (para "Desfazer"). */
export async function setTransactionsType(ids: string[], type: TxType): Promise<Transaction[]> {
  return db.transaction('rw', db.transactions, async () => {
    const found = await db.transactions.bulkGet(ids);
    const ts = nowIso();
    const before: Transaction[] = [];
    for (const tx of found) {
      if (!tx) continue;
      const patch = retypePatch(tx, type);
      if (!patch) continue;
      before.push(tx);
      await db.transactions.put({ ...tx, ...patch, updatedAt: ts });
    }
    return before;
  });
}

/** Substitui todas as regras (usado pelo "Desfazer" de uma mudança de categoria em lote). */
export async function replaceRules(rules: CategoryRule[]): Promise<void> {
  await db.transaction('rw', db.rules, async () => {
    await db.rules.clear();
    await db.rules.bulkPut(rules);
  });
}

/** Apaga várias de uma vez (atómico). As outras pontas de transferências ligadas ficam desligadas. */
export async function deleteTransactions(ids: string[]): Promise<void> {
  await db.transaction('rw', db.transactions, async () => {
    const gone = (await db.transactions.bulkGet(ids)).filter((t): t is Transaction => !!t);
    await db.transactions.bulkDelete(ids);
    await unlinkPartners(gone, nowIso());
  });
}

/**
 * Desliga as outras pontas das transferências de `gone` (transações que vão ser ou foram apagadas).
 * Tem de correr dentro de uma transação com `db.transactions`. Devolve as versões anteriores (para "Desfazer").
 */
async function unlinkPartners(gone: Transaction[], ts: string): Promise<Transaction[]> {
  const pairIds = new Set(gone.map((t) => t.transferPairId).filter((p): p is string => !!p));
  if (!pairIds.size) return [];
  const goneIds = new Set(gone.map((t) => t.id));
  const partners = (await db.transactions.where('transferPairId').anyOf([...pairIds]).toArray()).filter((t) => !goneIds.has(t.id));
  for (const p of partners) await db.transactions.put({ ...p, transferPairId: null, updatedAt: ts });
  return partners;
}

/* ───────────── Caixote do lixo (apagadas da lista) ───────────── */

/** Dias que uma transação apagada fica no caixote do lixo. */
export const TRASH_DAYS = 60;

/** Apaga da lista guardando no caixote do lixo (atómico). As outras pontas de transferências ficam desligadas. */
export async function trashTransactions(ids: string[]): Promise<void> {
  await db.transaction('rw', [db.transactions, db.trash], async () => {
    const gone = (await db.transactions.bulkGet(ids)).filter((t): t is Transaction => !!t);
    const ts = nowIso();
    await db.transactions.bulkDelete(gone.map((t) => t.id));
    await unlinkPartners(gone, ts);
    await db.trash.bulkPut(gone.map((tx) => ({ id: tx.id, deletedAt: ts, tx })));
  });
}

/** Repõe na lista (e tira do caixote). Usado pelo "Desfazer" e pelo botão Repor. */
export async function restoreFromTrash(ids: string[]): Promise<void> {
  await db.transaction('rw', [db.transactions, db.trash], async () => {
    const items = (await db.trash.bulkGet(ids)).filter((x): x is TrashedTransaction => !!x);
    await restoreTransactions(items.map((x) => x.tx));
    await db.trash.bulkDelete(items.map((x) => x.id));
  });
}

/** Apagadas, das mais recentes para as mais antigas. As que passaram de `TRASH_DAYS` são removidas de vez. */
export async function listTrash(): Promise<TrashedTransaction[]> {
  const limit = new Date(Date.parse(nowIso()) - TRASH_DAYS * 86_400_000).toISOString();
  await db.trash.where('deletedAt').below(limit).delete();
  return (await db.trash.toArray()).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export const emptyTrash = () => db.trash.clear();

/* ───────────── Transferências entre contas ───────────── */

/**
 * Liga pares de transações como as duas pontas de uma transferência: ficam do tipo transferência
 * (mantendo o sentido), sem categoria, com a outra conta indicada. Devolve as versões anteriores (para "Desfazer").
 */
export async function linkTransfers(pairs: [string, string][]): Promise<Transaction[]> {
  return db.transaction('rw', db.transactions, async () => {
    const ts = nowIso();
    const before: Transaction[] = [];
    for (const [aId, bId] of pairs) {
      const a = await db.transactions.get(aId);
      const b = await db.transactions.get(bId);
      if (!a || !b || a.transferPairId || b.transferPairId) continue;
      const pairId = newId();
      for (const [x, other] of [[a, b], [b, a]] as const) {
        before.push(x);
        await db.transactions.put({
          ...x,
          ...(retypePatch(x, 'transfer') ?? {}),
          counterAccountId: other.accountId ?? null,
          transferPairId: pairId,
          updatedAt: ts,
        });
      }
    }
    return before;
  });
}

/** Desliga as duas pontas de uma transferência (mantêm o tipo e a outra conta). */
export async function unlinkTransfer(txId: string): Promise<Transaction[]> {
  return db.transaction('rw', db.transactions, async () => {
    const tx = await db.transactions.get(txId);
    if (!tx?.transferPairId) return [];
    const legs = await db.transactions.where('transferPairId').equals(tx.transferPairId).toArray();
    const ts = nowIso();
    for (const l of legs) await db.transactions.put({ ...l, transferPairId: null, updatedAt: ts });
    return legs;
  });
}

/** A outra ponta de uma transferência ligada (ou undefined). */
export async function getTransferPartner(tx: Transaction): Promise<Transaction | undefined> {
  if (!tx.transferPairId) return undefined;
  return (await db.transactions.where('transferPairId').equals(tx.transferPairId).toArray()).find((t) => t.id !== tx.id);
}

/**
 * Repõe várias transações apagadas (usado pelo "Desfazer" do apagar em lote). Apagar desliga a outra ponta,
 * por isso uma ligação cuja outra ponta já não a tem fica sem efeito (evita pares coxos).
 */
export async function restoreTransactions(txs: Transaction[]): Promise<void> {
  await db.transaction('rw', db.transactions, async () => {
    const restoring = new Set(txs.map((t) => t.id));
    const counts = new Map<string, number>();
    for (const t of txs) if (t.transferPairId) counts.set(t.transferPairId, (counts.get(t.transferPairId) ?? 0) + 1);
    if (counts.size) for (const t of await db.transactions.where('transferPairId').anyOf([...counts.keys()]).toArray()) {
      if (!restoring.has(t.id)) counts.set(t.transferPairId as string, (counts.get(t.transferPairId as string) ?? 0) + 1);
    }
    await db.transactions.bulkPut(txs.map((t) => (t.transferPairId && (counts.get(t.transferPairId) ?? 0) < 2 ? { ...t, transferPairId: null } : t)));
  });
}


/* ───────────── Categorias ───────────── */
// Um nível de subcategorias: Category.parentId aponta para uma categoria principal (ou é null).
// `categoryId` de uma transação pode ser uma principal ou uma subcategoria. Para somar uma categoria
// com as subcategorias, usar `withDescendants` (src/domain/categories.ts) em `listTransactions({ categoryIds })`.

const norm = (s: string) => s.trim().toLocaleLowerCase();

export async function listCategories(): Promise<Category[]> {
  return db.categories.orderBy('order').toArray();
}

const siblings = (all: Category[], parentId: string | null) => all.filter((c) => (c.parentId ?? null) === parentId);

/** Nomes únicos entre irmãs (sem distinguir maiúsculas). */
function assertUniqueName(all: Category[], name: string, parentId: string | null, exceptId?: string): string {
  const clean = name.trim();
  if (!clean) throw new RepoError('EMPTY_NAME');
  if (siblings(all, parentId).some((c) => c.id !== exceptId && norm(c.name) === norm(clean))) throw new RepoError('DUPLICATE_NAME');
  return clean;
}

/** A principal tem de existir e de ser principal (só há um nível). */
function assertParent(all: Category[], parentId: string | null, selfId?: string): void {
  if (!parentId) return;
  const p = all.find((c) => c.id === parentId);
  if (!p || p.parentId || parentId === selfId) throw new RepoError('INVALID_PARENT');
  if (selfId && all.some((c) => c.parentId === selfId)) throw new RepoError('INVALID_PARENT'); // quem tem subcategorias não pode ser subcategoria
}

const nextOrder = (all: Category[], parentId: string | null) => siblings(all, parentId).reduce((m, c) => Math.max(m, c.order), -1) + 1;

async function compactOrder(parentId: string | null): Promise<void> {
  const all = await db.categories.toArray();
  const sib = siblings(all, parentId).sort((a, b) => a.order - b.order);
  for (let i = 0; i < sib.length; i++) if (sib[i].order !== i) await db.categories.update(sib[i].id, { order: i });
}

export async function createCategory(input: { name: string; icon?: string; color?: string; parentId?: string | null }): Promise<Category> {
  return db.transaction('rw', db.categories, async () => {
    const all = await db.categories.toArray();
    const parentId = input.parentId ?? null;
    assertParent(all, parentId);
    const name = assertUniqueName(all, input.name, parentId);
    const ts = nowIso();
    const cat: Category = {
      id: newId(),
      name,
      parentId,
      icon: input.icon ?? '🏷️',
      color: input.color ?? '#64748b',
      order: nextOrder(all, parentId),
      createdAt: ts,
      updatedAt: ts,
    };
    await db.categories.add(cat);
    return cat;
  });
}

export async function updateCategory(id: string, patch: Partial<Pick<Category, 'name' | 'icon' | 'color' | 'parentId'>>): Promise<Category> {
  return db.transaction('rw', db.categories, async () => {
    const all = await db.categories.toArray();
    const cur = all.find((c) => c.id === id);
    if (!cur) throw new RepoError('NOT_FOUND');
    const oldParent = cur.parentId ?? null;
    const parentId = patch.parentId !== undefined ? patch.parentId : oldParent;
    if (parentId !== oldParent) assertParent(all, parentId, id);
    const name = assertUniqueName(all, patch.name ?? cur.name, parentId, id);
    const next: Category = {
      ...cur,
      ...patch,
      name,
      parentId,
      order: parentId !== oldParent ? nextOrder(all, parentId) : cur.order,
      updatedAt: nowIso(),
    };
    await db.categories.put(next);
    if (parentId !== oldParent) await compactOrder(oldParent);
    return next;
  });
}

/** Define a ordem pela posição no array de ids (usar com irmãs: principais, ou subcategorias da mesma principal). */
export async function reorderCategories(orderedIds: string[]): Promise<void> {
  await db.transaction('rw', db.categories, async () => {
    const ts = nowIso();
    for (let i = 0; i < orderedIds.length; i++) {
      await db.categories.update(orderedIds[i], { order: i, updatedAt: ts });
    }
  });
}

/** Quantas transações usam cada categoria (para ordenar chips por uso). */
export async function categoryUsageCounts(): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  await db.transactions.each((t) => {
    if (t.categoryId) m.set(t.categoryId, (m.get(t.categoryId) ?? 0) + 1);
  });
  return m;
}

/**
 * Apaga uma categoria e as suas subcategorias. As transações de todas vão para `moveToId` (ou ficam sem
 * categoria se null). As regras aprendidas passam para `moveToId` ou são removidas se null. Atómico.
 */
export async function deleteCategory(id: string, moveToId: string | null): Promise<{ movedTransactions: number; deletedCategories: number }> {
  return db.transaction('rw', [db.categories, db.transactions, db.rules], async () => {
    const all = await db.categories.toArray();
    const cat = all.find((c) => c.id === id);
    if (!cat) throw new RepoError('NOT_FOUND');
    const gone = new Set([id, ...all.filter((c) => c.parentId === id).map((c) => c.id)]);
    if (moveToId && (gone.has(moveToId) || !all.some((c) => c.id === moveToId))) throw new RepoError('INVALID_TARGET');
    const ts = nowIso();
    const affected = await db.transactions.where('categoryId').anyOf([...gone]).toArray();
    for (const t of affected) await db.transactions.update(t.id, { categoryId: moveToId, updatedAt: ts });
    const rules = await db.rules.where('categoryId').anyOf([...gone]).toArray();
    for (const r of rules) {
      if (moveToId) await db.rules.update(r.id, { categoryId: moveToId, updatedAt: ts });
      else await db.rules.delete(r.id);
    }
    await db.categories.bulkDelete([...gone]);
    await compactOrder(cat.parentId ?? null);
    return { movedTransactions: affected.length, deletedCategories: gone.size };
  });
}

/* ───────────── Contas ───────────── */
// As contas são só as que o utilizador cria. Transações com accountId null ficam "sem conta".

export const listAccounts = (): Promise<Account[]> => db.accounts.orderBy('order').toArray();

function assertUniqueAccountName(all: Account[], name: string, exceptId?: string): string {
  const clean = name.trim();
  if (!clean) throw new RepoError('EMPTY_NAME');
  if (all.some((a) => a.id !== exceptId && norm(a.name) === norm(clean))) throw new RepoError('DUPLICATE_NAME');
  return clean;
}

export type AccountInput = Partial<Omit<Account, 'id' | 'order' | 'createdAt' | 'updatedAt'>> & { name: string };

export async function createAccount(input: AccountInput): Promise<Account> {
  return db.transaction('rw', db.accounts, async () => {
    const all = await db.accounts.toArray();
    const ts = nowIso();
    const acc: Account = {
      id: newId(),
      name: assertUniqueAccountName(all, input.name),
      icon: input.icon ?? '🏦',
      color: input.color ?? '#64748b',
      currency: input.currency ?? 'EUR',
      share: input.share ?? 1,
      incomingAs: input.incomingAs ?? 'income',
      isInvestment: input.isInvestment ?? false,
      ...(input.balanceReminderDays !== undefined ? { balanceReminderDays: input.balanceReminderDays } : {}),
      ...(input.shortName?.trim() ? { shortName: input.shortName.trim() } : {}),
      order: all.reduce((m, a) => Math.max(m, a.order), -1) + 1,
      createdAt: ts,
      updatedAt: ts,
    };
    await db.accounts.add(acc);
    return acc;
  });
}

export async function updateAccount(id: string, patch: Partial<Omit<Account, 'id' | 'order' | 'createdAt' | 'updatedAt'>>): Promise<Account> {
  return db.transaction('rw', db.accounts, async () => {
    const all = await db.accounts.toArray();
    const cur = all.find((a) => a.id === id);
    if (!cur) throw new RepoError('NOT_FOUND');
    const next: Account = { ...cur, ...patch, name: assertUniqueAccountName(all, patch.name ?? cur.name, id), updatedAt: nowIso() };
    await db.accounts.put(next);
    return next;
  });
}

export async function reorderAccounts(orderedIds: string[]): Promise<void> {
  await db.transaction('rw', db.accounts, async () => {
    const ts = nowIso();
    for (let i = 0; i < orderedIds.length; i++) await db.accounts.update(orderedIds[i], { order: i, updatedAt: ts });
  });
}

/** Quantas transações tem cada conta (chave null = sem conta). */
export async function accountUsageCounts(): Promise<Map<string | null, number>> {
  const m = new Map<string | null, number>();
  await db.transactions.each((t) => {
    const a = t.accountId ?? null;
    m.set(a, (m.get(a) ?? 0) + 1);
  });
  return m;
}

/**
 * Põe várias transações numa conta (null = sem conta). A parte do utilizador passa a ser a da conta.
 * Devolve as versões anteriores das que mudaram.
 */
export async function setTransactionsAccount(ids: string[], accountId: string | null): Promise<Transaction[]> {
  return db.transaction('rw', [db.transactions, db.accounts], async () => {
    const found = await db.transactions.bulkGet(ids);
    const ts = nowIso();
    const share = accountId ? ((await db.accounts.get(accountId))?.share ?? 1) : 1;
    const before: Transaction[] = [];
    for (const tx of found) {
      if (!tx || (tx.accountId ?? null) === accountId) continue;
      before.push(tx);
      await db.transactions.put({ ...tx, accountId, share, updatedAt: ts });
    }
    return before;
  });
}

export interface AccountDeletion {
  account: Account;
  /** Saldos conferidos da conta (apagados com ela). */
  checks?: BalanceCheck[];
  /** Transações antes da operação (movidas ou apagadas), para o "Desfazer". */
  transactions: Transaction[];
  /** Transações de outras contas alteradas (outra conta desta transação, ou par desligado), antes da operação. */
  touched?: Transaction[];
  deleted: boolean;
}

/**
 * Apaga uma conta (atómico). As transações vão para `moveTo` (outra conta ou null = sem conta),
 * ou são apagadas com `deleteTransactions`.
 * Nas outras contas: as que tinham esta conta como "outra conta" passam a ter `moveTo` (ou nenhuma),
 * e, se as transações forem apagadas, as outras pontas das transferências ficam desligadas.
 */
export async function deleteAccount(id: string, opts: { moveTo: string | null } | { deleteTransactions: true }): Promise<AccountDeletion> {
  return db.transaction('rw', [db.accounts, db.transactions, db.balanceChecks], async () => {
    const account = await db.accounts.get(id);
    if (!account) throw new RepoError('NOT_FOUND');
    const moveTo = 'moveTo' in opts ? opts.moveTo : null;
    if (moveTo && (moveTo === id || !(await db.accounts.get(moveTo)))) throw new RepoError('INVALID_TARGET');
    const deleted = 'deleteTransactions' in opts;
    const ts = nowIso();
    const all = await db.transactions.toArray();
    const transactions = all.filter((t) => t.accountId === id);

    if (deleted) await db.transactions.bulkDelete(transactions.map((t) => t.id));
    else {
      const share = moveTo ? ((await db.accounts.get(moveTo))?.share ?? 1) : 1;
      for (const t of transactions) {
        // Uma transferência para a conta de destino passaria a apontar para a própria conta.
        const selfCounter = !!t.counterAccountId && (t.counterAccountId === id || t.counterAccountId === moveTo);
        await db.transactions.put({ ...t, accountId: moveTo, share, ...(selfCounter ? { counterAccountId: null } : {}), updatedAt: ts });
      }
    }

    const goneIds = new Set(transactions.map((t) => t.id));
    const gonePairs = deleted ? new Set(transactions.map((t) => t.transferPairId).filter((p): p is string => !!p)) : new Set<string>();
    const touched: Transaction[] = [];
    for (const t of all) {
      if (goneIds.has(t.id)) continue;
      const counter = t.counterAccountId === id;
      const unlink = !!t.transferPairId && gonePairs.has(t.transferPairId);
      if (!counter && !unlink) continue;
      touched.push(t);
      await db.transactions.put({
        ...t,
        ...(counter ? { counterAccountId: moveTo && moveTo !== t.accountId ? moveTo : null } : {}),
        ...(unlink ? { transferPairId: null } : {}),
        updatedAt: ts,
      });
    }

    const checks = await db.balanceChecks.where('accountId').equals(id).toArray();
    await db.balanceChecks.bulkDelete(checks.map((c) => c.id));
    await db.accounts.delete(id);
    return { account, transactions, touched, deleted, checks };
  });
}

/** Aplica a parte (de 0 a 1) a todas as transações de uma conta. Devolve as anteriores (para "Desfazer"). */
export async function applyShareToAccount(accountId: string, share: number): Promise<Transaction[]> {
  return db.transaction('rw', db.transactions, async () => {
    const txs = await db.transactions.where('accountId').equals(accountId).toArray();
    const ts = nowIso();
    const before = txs.filter((t) => (t.share ?? 1) !== share);
    for (const t of before) await db.transactions.put({ ...t, share, updatedAt: ts });
    return before;
  });
}

export async function undoAccountDeletion(d: AccountDeletion): Promise<void> {
  await db.transaction('rw', [db.accounts, db.transactions, db.balanceChecks], async () => {
    await db.accounts.put(d.account);
    await db.transactions.bulkPut(d.transactions);
    if (d.touched?.length) await db.transactions.bulkPut(d.touched);
    if (d.checks?.length) await db.balanceChecks.bulkPut(d.checks);
  });
}

/* ───────────── Conferência de saldos ───────────── */
/** Saldos conferidos (todos, ou só os de uma conta). */
export const listBalanceChecks = (accountId?: string): Promise<BalanceCheck[]> =>
  accountId ? db.balanceChecks.where('accountId').equals(accountId).toArray() : db.balanceChecks.toArray();
/** Guarda um saldo conferido. O saldo anterior fica no histórico (é o ponto de partida deste). */
export async function addBalanceCheck(input: { accountId: string; date: ISODate; balance: number }): Promise<BalanceCheck> {
  if (!(await db.accounts.get(input.accountId))) throw new RepoError('NOT_FOUND');
  if (!Number.isFinite(input.balance)) throw new RepoError('INVALID');
  const ts = nowIso();
  const c: BalanceCheck = { id: newId(), accountId: input.accountId, date: input.date, balance: input.balance, createdAt: ts, updatedAt: ts };
  await db.balanceChecks.add(c);
  return c;
}
export const deleteBalanceCheck = (id: string) => db.balanceChecks.delete(id);
export const restoreBalanceCheck = (c: BalanceCheck) => db.balanceChecks.put(c);

/* ───────────── Regras aprendidas ───────────── */

export const listRules = (): Promise<CategoryRule[]> => db.rules.toArray();

export async function updateRule(id: string, patch: Partial<Pick<CategoryRule, 'categoryId' | 'type'>>): Promise<void> {
  await db.rules.update(id, { ...patch, updatedAt: nowIso() });
}

export const deleteRule = (id: string) => db.rules.delete(id);

/* ───────────── Regras de descrição ───────────── */

export const listDescriptionRules = (): Promise<DescriptionRule[]> => db.descriptionRules.toArray();

function checkRule(match: string, replacement: string): { match: string; replacement: string } {
  const m = match.trim();
  const r = replacement.trim();
  if (!m || !r) throw new RepoError('EMPTY_NAME');
  if (m === r) throw new RepoError('SAME_TEXT');
  return { match: m, replacement: r };
}

/** Cria uma regra, ou atualiza a substituição se já existir uma para a mesma descrição. */
export async function upsertDescriptionRule(match: string, replacement: string): Promise<DescriptionRule> {
  const v = checkRule(match, replacement);
  return db.transaction('rw', db.descriptionRules, async () => {
    const key = descKey(v.match);
    const ts = nowIso();
    const cur = await db.descriptionRules.where('matchKey').equals(key).first();
    const rule: DescriptionRule = cur
      ? { ...cur, replacement: v.replacement, updatedAt: ts }
      : { id: newId(), match: v.match, matchKey: key, replacement: v.replacement, createdAt: ts, updatedAt: ts };
    await db.descriptionRules.put(rule);
    return rule;
  });
}

/** Cria (sem id) ou edita (com id) uma regra. Recusa se já houver outra regra para a mesma descrição. */
export async function saveDescriptionRule(input: { id?: string; match: string; replacement: string }): Promise<DescriptionRule> {
  const v = checkRule(input.match, input.replacement);
  return db.transaction('rw', db.descriptionRules, async () => {
    const key = descKey(v.match);
    const clash = await db.descriptionRules.where('matchKey').equals(key).first();
    if (clash && clash.id !== input.id) throw new RepoError('DUPLICATE_NAME');
    const ts = nowIso();
    const cur = input.id ? await db.descriptionRules.get(input.id) : undefined;
    if (input.id && !cur) throw new RepoError('NOT_FOUND');
    const rule: DescriptionRule = { id: cur?.id ?? newId(), match: v.match, matchKey: key, replacement: v.replacement, createdAt: cur?.createdAt ?? ts, updatedAt: ts };
    await db.descriptionRules.put(rule);
    return rule;
  });
}

export const deleteDescriptionRule = (id: string) => db.descriptionRules.delete(id);

/** Descrições originais de transações importadas (sugestões ao criar uma regra). */
export async function listImportedDescriptions(): Promise<string[]> {
  const set = new Set<string>();
  await db.transactions.where('source').equals('csv').each((t) => set.add(t.originalDescription ?? t.description));
  return [...set].sort((a, b) => a.localeCompare(b));
}

/* ───────────── Histórico de importações ───────────── */

/** Importações, da mais recente para a mais antiga, com quantas transações ainda existem de cada uma. */
export async function listBatchesWithCounts(): Promise<{ batch: ImportBatch; count: number }[]> {
  const batches = await db.batches.toArray();
  const counts = new Map<string, number>();
  await db.transactions.each((t) => {
    if (t.importBatchId) counts.set(t.importBatchId, (counts.get(t.importBatchId) ?? 0) + 1);
  });
  return batches.sort((a, b) => b.importedAt.localeCompare(a.importedAt)).map((batch) => ({ batch, count: counts.get(batch.id) ?? 0 }));
}

/**
 * Apaga as transações de uma importação e o registo da importação (atómico). As regras aprendidas mantêm-se.
 * As outras pontas de transferências ligadas (noutras importações ou registos manuais) ficam desligadas.
 * Devolve o que foi apagado, para o "Desfazer". Depois disto, o mesmo ficheiro pode voltar a ser importado.
 */
export interface BatchDeletion {
  transactions: Transaction[];
  batch: ImportBatch | undefined;
  /** Outras pontas desligadas, antes da operação (para o "Desfazer" voltar a ligá-las). */
  partners?: Transaction[];
}

export async function deleteBatch(batchId: string): Promise<BatchDeletion> {
  return db.transaction('rw', [db.transactions, db.batches], async () => {
    const transactions = await db.transactions.where('importBatchId').equals(batchId).toArray();
    const batch = await db.batches.get(batchId);
    await db.transactions.bulkDelete(transactions.map((t) => t.id));
    const partners = await unlinkPartners(transactions, nowIso());
    await db.batches.delete(batchId);
    return { transactions, batch, partners };
  });
}

export async function restoreBatch(data: BatchDeletion): Promise<void> {
  await db.transaction('rw', [db.transactions, db.batches], async () => {
    await db.transactions.bulkPut(data.transactions);
    if (data.partners?.length) await db.transactions.bulkPut(data.partners);
    if (data.batch) await db.batches.put(data.batch);
  });
}

/* ───────────── Importação de CSV ───────────── */

export const listProfiles = (): Promise<ImportProfile[]> => db.profiles.toArray();
export const saveProfile = (p: ImportProfile) => db.profiles.put(p);

export const getDraft = (): Promise<ImportDraft | undefined> => db.drafts.get('current');
export const saveDraft = (d: ImportDraft) => db.drafts.put(d);
export const deleteDraft = () => db.drafts.delete('current');

/** Hashes (de entre os dados) que já existem na base. Com `accountId`, só nessa conta (null = sem conta). */
export async function findExistingHashes(hashes: string[], accountId?: string | null): Promise<Set<string>> {
  if (!hashes.length) return new Set();
  let rows = await db.transactions.where('importHash').anyOf(hashes).toArray();
  if (accountId !== undefined) rows = rows.filter((r) => (r.accountId ?? null) === accountId);
  return new Set(rows.map((r) => r.importHash as string));
}

/** Quantos destes hashes existem em cada uma das OUTRAS contas (para avisar de um ficheiro na conta errada). */
export async function hashesInOtherAccounts(hashes: string[], accountId: string | null): Promise<{ accountId: string | null; count: number }[]> {
  if (!hashes.length) return [];
  const rows = await db.transactions.where('importHash').anyOf(hashes).toArray();
  const m = new Map<string | null, number>();
  for (const r of rows) {
    const a = r.accountId ?? null;
    if (a !== accountId) m.set(a, (m.get(a) ?? 0) + 1);
  }
  return [...m.entries()].map(([a, count]) => ({ accountId: a, count })).sort((x, y) => y.count - x.count);
}

export const listManualTransactions = (): Promise<Transaction[]> => db.transactions.where('source').equals('manual').toArray();

/* ───────────── Definições ───────────── */

export function defaultSettings(language: Language = 'pt-PT'): Settings {
  return {
    id: 'main',
    language,
    baseCurrency: 'EUR',
    schemaVersion: SCHEMA_VERSION,
    lastBackupAt: null,
    backupReminderEnabled: true,
    onboardingDone: false,
  };
}

export async function getSettings(initialLanguage: Language = 'pt-PT'): Promise<Settings> {
  const s = await db.settings.get('main');
  if (s) return s;
  const fresh = defaultSettings(initialLanguage);
  await db.settings.put(fresh);
  return fresh;
}

export async function updateSettings(patch: Partial<Omit<Settings, 'id'>>): Promise<Settings> {
  const cur = await getSettings();
  const next = { ...cur, ...patch };
  await db.settings.put(next);
  return next;
}

/* ───────────── Câmbio (cache) ───────────── */

export const getCachedFx = (date: ISODate) => db.fxRates.get(date);
export const putCachedFx = (r: FxRate) => db.fxRates.put(r);
export const listCachedFx = () => db.fxRates.toArray();
/** Nota: o IndexedDB não indexa booleanos, por isso filtra-se em memória. */
export const listFxPendingTransactions = () => db.transactions.filter((t) => t.fxPending).toArray();
