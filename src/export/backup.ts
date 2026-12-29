/**
 * Backup completo (ZIP) e restauro. Formato documentado em docs/data-model.md.
 *
 *   expense-tracker-backup-AAAA-MM-DD.zip
 *     backup.json    { transactions, accounts, balanceChecks, categories, rules, descriptionRules, profiles, batches, fxRates, settings }
 *     manifest.json  { appName, schemaVersion, exportedAt, counts, checksum (SHA-256 de backup.json) }
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { db } from '../data/db';
import { newId } from '../data/repository';
import {
  SCHEMA_VERSION,
  type Account,
  type BalanceCheck,
  type Category,
  type CategoryRule,
  type DescriptionRule,
  type FxRate,
  type ImportBatch,
  type ImportProfile,
  type Settings,
  type Transaction,
} from '../data/types';
import { nowIso } from '../domain/clock';
import { sha256HexBytes } from '../domain/hash';

export const BACKUP_APP_NAME = 'expense-tracker';

export interface BackupData {
  transactions: Transaction[];
  accounts: Account[];
  balanceChecks: BalanceCheck[];
  categories: Category[];
  rules: CategoryRule[];
  descriptionRules: DescriptionRule[];
  profiles: ImportProfile[];
  batches: ImportBatch[];
  fxRates: FxRate[];
  settings: Settings | null;
}

export interface Manifest {
  appName: string;
  schemaVersion: number;
  exportedAt: string;
  counts: Record<keyof BackupData, number>;
  checksum: string;
}

const TABLES = ['transactions', 'accounts', 'balanceChecks', 'categories', 'rules', 'descriptionRules', 'profiles', 'batches', 'fxRates'] as const;
/** Versão do esquema em que cada tabela passou a existir (backups mais antigos não a têm). */
const TABLE_SINCE: Partial<Record<keyof BackupData, number>> = { descriptionRules: 3, accounts: 5, balanceChecks: 6 };
type TableName = (typeof TABLES)[number];

/* ───────────── Exportar ───────────── */

export async function collectBackupData(): Promise<BackupData> {
  return db.transaction('r', [db.transactions, db.accounts, db.balanceChecks, db.categories, db.rules, db.descriptionRules, db.profiles, db.batches, db.fxRates, db.settings], async () => ({
    transactions: await db.transactions.toArray(),
    accounts: await db.accounts.orderBy('order').toArray(),
    balanceChecks: await db.balanceChecks.toArray(),
    categories: await db.categories.orderBy('order').toArray(),
    rules: await db.rules.toArray(),
    descriptionRules: await db.descriptionRules.toArray(),
    profiles: await db.profiles.toArray(),
    batches: await db.batches.toArray(),
    fxRates: await db.fxRates.toArray(),
    settings: (await db.settings.get('main')) ?? null,
  }));
}

export function countsOf(d: BackupData): Manifest['counts'] {
  return {
    transactions: d.transactions.length,
    accounts: d.accounts.length,
    balanceChecks: d.balanceChecks.length,
    categories: d.categories.length,
    rules: d.rules.length,
    descriptionRules: d.descriptionRules.length,
    profiles: d.profiles.length,
    batches: d.batches.length,
    fxRates: d.fxRates.length,
    settings: d.settings ? 1 : 0,
  };
}

export async function buildBackupZip(data: BackupData, exportedAt: string = nowIso()): Promise<{ bytes: Uint8Array; manifest: Manifest }> {
  const backupBytes = strToU8(JSON.stringify(data));
  const manifest: Manifest = {
    appName: BACKUP_APP_NAME,
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    counts: countsOf(data),
    checksum: await sha256HexBytes(backupBytes),
  };
  const bytes = zipSync({ 'backup.json': backupBytes, 'manifest.json': strToU8(JSON.stringify(manifest, null, 2)) }, { level: 6 });
  return { bytes, manifest };
}

/* ───────────── Ler e validar ───────────── */

export type BackupErrorCode = 'NOT_ZIP' | 'MISSING_FILES' | 'BAD_MANIFEST' | 'WRONG_APP' | 'BAD_CHECKSUM' | 'TOO_NEW' | 'BAD_DATA';

export class BackupError extends Error {
  constructor(public code: BackupErrorCode) {
    super(code);
    this.name = 'BackupError';
  }
}

export interface ParsedBackup {
  manifest: Manifest;
  data: BackupData;
  /** Versão do esquema de onde veio o backup (antes de migrar). */
  fromVersion: number;
}

/**
 * Migrações do conteúdo do backup, de uma versão do esquema para a seguinte.
 * Ao subir SCHEMA_VERSION, acrescentar aqui o passo de `n` para `n + 1`.
 */
type RawBackup = Record<string, unknown>;
const MIGRATIONS: Record<number, (d: RawBackup) => RawBackup> = {
  // v1 -> v2: acrescenta a tabela de rascunhos (fora do backup) e `Transaction.completedDate` (opcional). Sem alterações aos dados.
  1: (d) => d,
  // v2 -> v3: nova tabela de regras de descrição.
  2: (d) => ({ ...d, descriptionRules: Array.isArray(d.descriptionRules) ? d.descriptionRules : [] }),
  // v3 -> v4: subcategorias. As categorias antigas passam a principais.
  // v4 -> v5: contas. As transações antigas ficam sem conta.
  4: (d) => ({ ...d, accounts: Array.isArray(d.accounts) ? d.accounts : [] }),
  // v5 -> v6: saldos conferidos por conta.
  5: (d) => ({ ...d, balanceChecks: Array.isArray(d.balanceChecks) ? d.balanceChecks : [] }),
  // v7 -> v8: caixote do lixo, fora do backup. Sem alterações aos dados.
  7: (d) => d,
  6: (d) => d, // v7 só acrescenta um índice: os dados não mudam
  3: (d) => ({
    ...d,
    categories: Array.isArray(d.categories) ? (d.categories as RawBackup[]).map((c) => ({ ...c, parentId: c.parentId ?? null })) : d.categories,
  }),
};

/** Garante um só nível: uma subcategoria tem de apontar para uma principal que exista; senão passa a principal. */
function normalizeTree(cats: Category[]): Category[] {
  const byId = new Map(cats.map((c) => [c.id, c]));
  return cats.map((c) => {
    const p = c.parentId ? byId.get(c.parentId) : undefined;
    return { ...c, parentId: p && !p.parentId && p.id !== c.id ? p.id : null };
  });
}

export function migrateBackup(data: RawBackup, from: number, to: number = SCHEMA_VERSION): RawBackup {
  let cur = data;
  for (let v = from; v < to; v++) cur = MIGRATIONS[v]?.(cur) ?? cur;
  return cur;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function validateData(raw: unknown): BackupData {
  if (!isObj(raw)) throw new BackupError('BAD_DATA');
  for (const k of TABLES) if (!Array.isArray(raw[k])) throw new BackupError('BAD_DATA');
  const arr = (k: TableName) => raw[k] as Record<string, unknown>[];
  const needIds = (k: TableName, field: string) => {
    if (!arr(k).every((r) => isObj(r) && typeof r[field] === 'string' && (r[field] as string).length > 0)) throw new BackupError('BAD_DATA');
  };
  needIds('transactions', 'id');
  needIds('categories', 'id');
  needIds('rules', 'id');
  needIds('descriptionRules', 'id');
  needIds('accounts', 'id');
  needIds('balanceChecks', 'id');
  if (!arr('balanceChecks').every((c) => typeof c.accountId === 'string' && typeof c.date === 'string' && typeof c.balance === 'number')) throw new BackupError('BAD_DATA');
  if (!arr('accounts').every((a) => typeof a.name === 'string')) throw new BackupError('BAD_DATA');
  if (!arr('descriptionRules').every((r) => typeof r.matchKey === 'string' && typeof r.replacement === 'string')) throw new BackupError('BAD_DATA');
  needIds('profiles', 'id');
  needIds('batches', 'id');
  needIds('fxRates', 'date');
  if (!arr('transactions').every((t) => typeof t.date === 'string' && typeof t.amount === 'number' && typeof t.currency === 'string')) throw new BackupError('BAD_DATA');
  if (!arr('categories').every((c) => typeof c.name === 'string' && (c.parentId === undefined || c.parentId === null || typeof c.parentId === 'string'))) throw new BackupError('BAD_DATA');
  if (raw.settings !== null && raw.settings !== undefined && !isObj(raw.settings)) throw new BackupError('BAD_DATA');
  const data = raw as unknown as BackupData;
  return { ...data, categories: normalizeTree(data.categories.map((c) => ({ ...c, parentId: c.parentId ?? null }))), settings: (raw.settings as Settings | null | undefined) ?? null };
}

/** Valida e lê um ZIP de backup. Nunca altera a base de dados. */
export async function readBackup(bytes: Uint8Array): Promise<ParsedBackup> {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new BackupError('NOT_ZIP');
  }
  if (!files['backup.json'] || !files['manifest.json']) throw new BackupError('MISSING_FILES');

  let manifest: Manifest;
  try {
    manifest = JSON.parse(strFromU8(files['manifest.json'])) as Manifest;
  } catch {
    throw new BackupError('BAD_MANIFEST');
  }
  if (!isObj(manifest) || typeof manifest.schemaVersion !== 'number' || typeof manifest.checksum !== 'string' || !isObj(manifest.counts)) {
    throw new BackupError('BAD_MANIFEST');
  }
  if (manifest.appName !== BACKUP_APP_NAME) throw new BackupError('WRONG_APP');
  if ((await sha256HexBytes(files['backup.json'])) !== manifest.checksum) throw new BackupError('BAD_CHECKSUM');
  if (manifest.schemaVersion > SCHEMA_VERSION) throw new BackupError('TOO_NEW');

  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(files['backup.json']));
  } catch {
    throw new BackupError('BAD_DATA');
  }
  if (!isObj(raw)) throw new BackupError('BAD_DATA');
  const data = validateData(migrateBackup(raw, manifest.schemaVersion));
  const counts = countsOf(data);
  for (const k of Object.keys(counts) as (keyof BackupData)[]) {
    // Tabelas que ainda não existiam na versão do backup contam como 0.
    const expected = manifest.counts[k] ?? (manifest.schemaVersion < (TABLE_SINCE[k] ?? 0) ? 0 : undefined);
    if (expected !== counts[k]) throw new BackupError('BAD_DATA'); // o manifesto não bate com o conteúdo
  }
  return { manifest, data, fromVersion: manifest.schemaVersion };
}

/* ───────────── Restaurar ───────────── */

export type RestoreMode = 'merge' | 'replace';
export interface TableResult {
  added: number;
  updated: number;
  ignored: number;
}
export type RestoreResult = Record<TableName, TableResult>;

const blank = (): TableResult => ({ added: 0, updated: 0, ignored: 0 });
const newer = (a: string | undefined, b: string | undefined) => (a ?? '') > (b ?? '');

/**
 * Restaura os dados num só passo (atómico: ou entra tudo ou nada).
 * - replace: apaga os dados atuais e repõe os do backup.
 * - merge: junta por `id`. O que já existe é mantido; em conflito prevalece o `updatedAt` mais recente.
 *   Transações com o mesmo `importHash` não são duplicadas. Categorias com o mesmo nome (sem distinguir
 *   maiúsculas) contam como a mesma, e as referências do backup são redirecionadas.
 */
export async function restoreBackup(data: BackupData, mode: RestoreMode): Promise<RestoreResult> {
  const res = Object.fromEntries(TABLES.map((t) => [t, blank()])) as RestoreResult;

  await db.transaction('rw', [db.transactions, db.accounts, db.balanceChecks, db.categories, db.rules, db.descriptionRules, db.profiles, db.batches, db.fxRates, db.settings, db.drafts, db.trash], async () => {
    if (mode === 'replace') {
      await Promise.all([db.transactions, db.accounts, db.balanceChecks, db.categories, db.rules, db.descriptionRules, db.profiles, db.batches, db.fxRates, db.drafts, db.trash].map((t) => t.clear()));
      await db.transactions.bulkPut(data.transactions);
      await db.accounts.bulkPut(data.accounts);
      await db.balanceChecks.bulkPut(data.balanceChecks);
      await db.categories.bulkPut(data.categories);
      await db.rules.bulkPut(data.rules);
      await db.descriptionRules.bulkPut(data.descriptionRules);
      await db.profiles.bulkPut(data.profiles);
      await db.batches.bulkPut(data.batches);
      await db.fxRates.bulkPut(data.fxRates);
      const s = data.settings;
      await db.settings.put({
        id: 'main',
        language: s?.language ?? 'pt-PT',
        baseCurrency: 'EUR',
        schemaVersion: SCHEMA_VERSION,
        lastBackupAt: s?.lastBackupAt ?? null,
        backupReminderEnabled: s?.backupReminderEnabled ?? true,
        onboardingDone: s?.onboardingDone ?? data.categories.length > 0,
        // Campos opcionais: só se o backup os tiver (backups antigos não têm).
        ...(s?.lastManualAccountId !== undefined ? { lastManualAccountId: s.lastManualAccountId } : {}),
        ...(s?.accountsIntroDismissed !== undefined ? { accountsIntroDismissed: s.accountsIntroDismissed } : {}),
        ...(s?.savingsGoals !== undefined ? { savingsGoals: s.savingsGoals } : {}),
        ...(s?.savingsGoal !== undefined ? { savingsGoal: s.savingsGoal } : {}),
        ...(s?.savingsGoalOn !== undefined ? { savingsGoalOn: s.savingsGoalOn } : {}),
      });
      for (const t of TABLES) res[t].added = data[t].length;
      return;
    }

    // ── juntar ──
    // Categorias: iguais pelo id, ou pelo nome entre irmãs (sem distinguir maiúsculas). Principais primeiro.
    const cats = await db.categories.toArray();
    const catById = new Map(cats.map((c) => [c.id, c]));
    const keyOf = (parentId: string | null, name: string) => `${parentId ?? ''}|${name.trim().toLocaleLowerCase()}`;
    const catByKey = new Map(cats.map((c) => [keyOf(c.parentId ?? null, c.name), c]));
    const remap = new Map<string, string>();
    const orderFor = (parentId: string | null) =>
      [...catById.values()].filter((c) => (c.parentId ?? null) === parentId).reduce((m, c) => Math.max(m, c.order), -1) + 1;
    const incoming = [...data.categories].sort((x, y) => (x.parentId ? 1 : 0) - (y.parentId ? 1 : 0) || x.order - y.order);
    for (const c0 of incoming) {
      const wanted = c0.parentId ? (remap.get(c0.parentId) ?? c0.parentId) : null;
      const parent = wanted ? catById.get(wanted) : undefined;
      const parentId = parent && !parent.parentId ? parent.id : null;
      const c = { ...c0, parentId };
      const byId = catById.get(c.id);
      if (byId) {
        // A estrutura (principal e ordem) é a deste dispositivo; o resto prevalece se o backup for mais recente.
        const clash = catByKey.get(keyOf(byId.parentId ?? null, c.name));
        if (newer(c.updatedAt, byId.updatedAt) && (!clash || clash.id === c.id)) {
          const upd = { ...c, parentId: byId.parentId ?? null, order: byId.order };
          await db.categories.put(upd);
          catByKey.delete(keyOf(byId.parentId ?? null, byId.name));
          catById.set(upd.id, upd);
          catByKey.set(keyOf(upd.parentId, upd.name), upd);
          res.categories.updated++;
        } else res.categories.ignored++;
        continue;
      }
      const same = catByKey.get(keyOf(parentId, c.name));
      if (same) {
        remap.set(c.id, same.id);
        res.categories.ignored++;
        continue;
      }
      const added = { ...c, order: orderFor(parentId) };
      await db.categories.add(added);
      catById.set(added.id, added);
      catByKey.set(keyOf(parentId, added.name), added);
      res.categories.added++;
    }
    const cat = (id: string | null) => (id ? (remap.get(id) ?? id) : null);

    // Contas: iguais pelo id, ou pelo nome (sem distinguir maiúsculas).
    const accs = await db.accounts.toArray();
    const accById = new Map(accs.map((a) => [a.id, a]));
    const accByName = new Map(accs.map((a) => [a.name.trim().toLocaleLowerCase(), a]));
    const accRemap = new Map<string, string>();
    let accOrder = accs.reduce((m, a) => Math.max(m, a.order), -1) + 1;
    for (const a of [...data.accounts].sort((x, y) => x.order - y.order)) {
      const byId = accById.get(a.id);
      if (byId) {
        const clash = accByName.get(a.name.trim().toLocaleLowerCase());
        if (newer(a.updatedAt, byId.updatedAt) && (!clash || clash.id === a.id)) {
          await db.accounts.put({ ...a, order: byId.order });
          res.accounts.updated++;
        } else res.accounts.ignored++;
        continue;
      }
      const same = accByName.get(a.name.trim().toLocaleLowerCase());
      if (same) {
        accRemap.set(a.id, same.id);
        res.accounts.ignored++;
        continue;
      }
      const added = { ...a, order: accOrder++ };
      await db.accounts.add(added);
      accById.set(added.id, added);
      accByName.set(added.name.trim().toLocaleLowerCase(), added);
      res.accounts.added++;
    }
    const acc = (id: string | null | undefined) => (id ? (accRemap.get(id) ?? (accById.has(id) ? id : null)) : null);

    // Saldos conferidos: pelo id, na conta correspondente (os de contas que não existem ficam de fora).
    const checkIds = new Set((await db.balanceChecks.toArray()).map((c) => c.id));
    for (const c of data.balanceChecks) {
      const accountId = acc(c.accountId);
      if (checkIds.has(c.id) || !accountId) res.balanceChecks.ignored++;
      else {
        await db.balanceChecks.add({ ...c, accountId });
        checkIds.add(c.id);
        res.balanceChecks.added++;
      }
    }
    // Transações
    const existingIds = new Map((await db.transactions.toArray()).map((t) => [t.id, t]));
    // Duplicados por conta: o mesmo hash noutra conta é outra transação.
    const hashKey = (t: { accountId?: string | null; importHash: string | null }) => `${t.accountId ?? ''}|${t.importHash}`;
    const existingHashes = new Set([...existingIds.values()].filter((t) => t.importHash).map(hashKey));
    for (const t of data.transactions) {
      const cur = existingIds.get(t.id);
      if (cur) {
        if (newer(t.updatedAt, cur.updatedAt)) {
          await db.transactions.put({ ...t, categoryId: cat(t.categoryId), accountId: acc(t.accountId), counterAccountId: acc(t.counterAccountId) });
          res.transactions.updated++;
        } else res.transactions.ignored++;
      } else if (t.importHash && existingHashes.has(hashKey({ accountId: acc(t.accountId), importHash: t.importHash }))) {
        res.transactions.ignored++;
      } else {
        const mapped = { ...t, categoryId: cat(t.categoryId), accountId: acc(t.accountId), counterAccountId: acc(t.counterAccountId) };
        await db.transactions.add(mapped);
        if (t.importHash) existingHashes.add(hashKey(mapped));
        res.transactions.added++;
      }
    }

    // Regras (únicas por comerciante)
    const rules = await db.rules.toArray();
    const ruleByMerchant = new Map(rules.map((r) => [r.merchant, r]));
    const ruleIds = new Set(rules.map((r) => r.id));
    for (const r of data.rules) {
      const cur = ruleByMerchant.get(r.merchant);
      if (cur) {
        if (newer(r.updatedAt, cur.updatedAt)) {
          await db.rules.put({ ...r, id: cur.id, categoryId: cat(r.categoryId) });
          res.rules.updated++;
        } else res.rules.ignored++;
      } else {
        const id = ruleIds.has(r.id) ? newId() : r.id;
        const added = { ...r, id, categoryId: cat(r.categoryId) };
        await db.rules.add(added);
        ruleByMerchant.set(added.merchant, added);
        ruleIds.add(id);
        res.rules.added++;
      }
    }

    // Regras de descrição (únicas pela descrição original)
    const dRules = await db.descriptionRules.toArray();
    const dByKey = new Map(dRules.map((r) => [r.matchKey, r]));
    const dIds = new Set(dRules.map((r) => r.id));
    for (const r of data.descriptionRules) {
      const cur = dByKey.get(r.matchKey);
      if (cur) {
        if (newer(r.updatedAt, cur.updatedAt)) {
          await db.descriptionRules.put({ ...r, id: cur.id });
          res.descriptionRules.updated++;
        } else res.descriptionRules.ignored++;
      } else {
        const added = { ...r, id: dIds.has(r.id) ? newId() : r.id };
        await db.descriptionRules.add(added);
        dByKey.set(added.matchKey, added);
        dIds.add(added.id);
        res.descriptionRules.added++;
      }
    }

    // Perfis de importação (um por assinatura de cabeçalho)
    const profiles = await db.profiles.toArray();
    const profById = new Map(profiles.map((p) => [p.id, p]));
    const sigs = new Set(profiles.map((p) => p.headerSignature));
    for (const p of data.profiles) {
      const cur = profById.get(p.id);
      if (cur) {
        if (newer(p.updatedAt, cur.updatedAt)) {
          await db.profiles.put(p);
          res.profiles.updated++;
        } else res.profiles.ignored++;
      } else if (sigs.has(p.headerSignature)) {
        res.profiles.ignored++;
      } else {
        await db.profiles.add(p);
        sigs.add(p.headerSignature);
        res.profiles.added++;
      }
    }

    // Lotes de importação
    const batchIds = new Set((await db.batches.toArray()).map((b) => b.id));
    for (const b of data.batches) {
      if (batchIds.has(b.id)) res.batches.ignored++;
      else {
        await db.batches.add({ ...b, accountId: acc(b.accountId) });
        res.batches.added++;
      }
    }

    // Taxas em cache: acrescenta as datas que faltam e as moedas que faltam
    for (const f of data.fxRates) {
      const cur = await db.fxRates.get(f.date);
      if (!cur) {
        await db.fxRates.add(f);
        res.fxRates.added++;
      } else {
        const merged = { ...f.rates, ...cur.rates };
        if (Object.keys(merged).length > Object.keys(cur.rates).length) {
          await db.fxRates.put({ ...cur, rates: merged });
          res.fxRates.updated++;
        } else res.fxRates.ignored++;
      }
    }
    // As definições locais mantêm-se.
  });
  return res;
}
