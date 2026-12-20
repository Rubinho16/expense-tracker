/**
 * Camada de acesso aos dados. O Módulo 2 (Análise) deve ler SÓ através destas funções.
 * Nenhum componente de UI fala diretamente com o Dexie.
 */
import { db } from './db';
import { nowIso } from '../domain/clock';
import {
  SCHEMA_VERSION,
  type Category,
  type CategoryRule,
  type FxRate,
  type ImportDraft,
  type ImportProfile,
  type ISODate,
  type Language,
  type Settings,
  type Transaction,
  type TxType,
} from './types';

export const newId = (): string => crypto.randomUUID();

export class RepoError extends Error {
  constructor(public code: 'EMPTY_NAME' | 'DUPLICATE_NAME' | 'NOT_FOUND' | 'INVALID_TARGET', message?: string) {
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

export const deleteTransaction = (id: string) => db.transactions.delete(id);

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

/** Substitui todas as regras (usado pelo "Desfazer" de uma mudança de categoria em lote). */
export async function replaceRules(rules: CategoryRule[]): Promise<void> {
  await db.transaction('rw', db.rules, async () => {
    await db.rules.clear();
    await db.rules.bulkPut(rules);
  });
}

/** Apaga várias de uma vez (atómico). */
export const deleteTransactions = (ids: string[]) => db.transactions.bulkDelete(ids);

/** Repõe várias transações apagadas (usado pelo "Desfazer" do apagar em lote). */
export const restoreTransactions = (txs: Transaction[]) => db.transactions.bulkPut(txs);

/** Repõe uma transação apagada (usado pelo "Desfazer"). */
export const restoreTransaction = (tx: Transaction) => db.transactions.put(tx);

export const findTransactionByHash = (hash: string) => db.transactions.where('importHash').equals(hash).first();

/* ───────────── Categorias ───────────── */

const norm = (s: string) => s.trim().toLocaleLowerCase();

export async function listCategories(): Promise<Category[]> {
  return db.categories.orderBy('order').toArray();
}

async function assertUniqueName(name: string, exceptId?: string): Promise<string> {
  const clean = name.trim();
  if (!clean) throw new RepoError('EMPTY_NAME');
  const all = await db.categories.toArray();
  if (all.some((c) => c.id !== exceptId && norm(c.name) === norm(clean))) throw new RepoError('DUPLICATE_NAME');
  return clean;
}

export async function createCategory(input: { name: string; icon?: string; color?: string }): Promise<Category> {
  return db.transaction('rw', db.categories, async () => {
    const name = await assertUniqueName(input.name);
    const count = await db.categories.count();
    const ts = nowIso();
    const cat: Category = {
      id: newId(),
      name,
      icon: input.icon ?? '🏷️',
      color: input.color ?? '#64748b',
      order: count,
      createdAt: ts,
      updatedAt: ts,
    };
    await db.categories.add(cat);
    return cat;
  });
}

export async function updateCategory(id: string, patch: Partial<Pick<Category, 'name' | 'icon' | 'color'>>): Promise<Category> {
  return db.transaction('rw', db.categories, async () => {
    const cur = await db.categories.get(id);
    if (!cur) throw new RepoError('NOT_FOUND');
    const name = patch.name !== undefined ? await assertUniqueName(patch.name, id) : cur.name;
    const next: Category = { ...cur, ...patch, name, updatedAt: nowIso() };
    await db.categories.put(next);
    return next;
  });
}

/** Define a ordem pela posição no array de ids. */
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
 * Apaga uma categoria. As transações vão para `moveToId` (ou ficam sem categoria se null).
 * As regras aprendidas passam para `moveToId` ou são removidas se null. Atómico.
 */
export async function deleteCategory(id: string, moveToId: string | null): Promise<{ movedTransactions: number }> {
  if (moveToId === id) throw new RepoError('INVALID_TARGET');
  return db.transaction('rw', [db.categories, db.transactions, db.rules], async () => {
    if (moveToId && !(await db.categories.get(moveToId))) throw new RepoError('INVALID_TARGET');
    if (!(await db.categories.get(id))) throw new RepoError('NOT_FOUND');
    const ts = nowIso();
    const affected = await db.transactions.where('categoryId').equals(id).toArray();
    for (const t of affected) await db.transactions.update(t.id, { categoryId: moveToId, updatedAt: ts });
    if (moveToId) {
      const rules = await db.rules.where('categoryId').equals(id).toArray();
      for (const r of rules) await db.rules.update(r.id, { categoryId: moveToId, updatedAt: ts });
    } else {
      await db.rules.where('categoryId').equals(id).delete();
    }
    await db.categories.delete(id);
    // compacta a ordem
    const rest = await db.categories.orderBy('order').toArray();
    for (let i = 0; i < rest.length; i++) if (rest[i].order !== i) await db.categories.update(rest[i].id, { order: i });
    return { movedTransactions: affected.length };
  });
}

/* ───────────── Regras aprendidas ───────────── */

export const listRules = (): Promise<CategoryRule[]> => db.rules.toArray();

export async function updateRule(id: string, patch: Partial<Pick<CategoryRule, 'categoryId' | 'type'>>): Promise<void> {
  await db.rules.update(id, { ...patch, updatedAt: nowIso() });
}

export const deleteRule = (id: string) => db.rules.delete(id);

/* ───────────── Importação de CSV ───────────── */

export const listProfiles = (): Promise<ImportProfile[]> => db.profiles.toArray();
export const saveProfile = (p: ImportProfile) => db.profiles.put(p);

export const getDraft = (): Promise<ImportDraft | undefined> => db.drafts.get('current');
export const saveDraft = (d: ImportDraft) => db.drafts.put(d);
export const deleteDraft = () => db.drafts.delete('current');

/** Hashes (de entre os dados) que já existem na base. */
export async function findExistingHashes(hashes: string[]): Promise<Set<string>> {
  if (!hashes.length) return new Set();
  const rows = await db.transactions.where('importHash').anyOf(hashes).toArray();
  return new Set(rows.map((r) => r.importHash as string));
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
