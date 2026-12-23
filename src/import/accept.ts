import { db } from '../data/db';
import { newId } from '../data/repository';
import type { DraftRow, ImportDraft, Transaction, TxType } from '../data/types';
import { nowIso } from '../domain/clock';
import { learn } from '../domain/learning';
import { retypePatch } from '../domain/manualTx';
import { needsCategory } from './draftOps';

/** Uma linha pode ser validada se está incluída e já tem categoria (ou é uma transferência). */
export const isValidatable = (r: DraftRow): boolean => r.included && !needsCategory(r);

export interface CommitResult {
  /** Rascunho depois da validação (sem as linhas validadas). */
  draft: ImportDraft;
  /** true se já não sobram linhas e o rascunho foi apagado. */
  finished: boolean;
  imported: number;
  /** Linhas que, entretanto, já existiam na base (não foram importadas). */
  duplicates: number;
  rulesLearned: number;
  rulesUpdated: number;
}

/**
 * Valida linhas: passam para a lista geral de transações tal como estão (categoria, tipo, etc.)
 * e saem do rascunho. As restantes ficam em stand-by na importação. Tudo numa só transação
 * (atómico), incluindo a aprendizagem das regras e a atualização do rascunho guardado.
 * `reasonText` converte o motivo estruturado da linha em texto legível (no idioma atual).
 */
export async function commitRows(draft: ImportDraft, ids: string[], reasonText: (r: DraftRow) => string): Promise<CommitResult> {
  const wanted = new Set(ids);
  const rows = draft.rows.filter((r) => wanted.has(r.id) && isValidatable(r));
  if (!rows.length) return { draft, finished: false, imported: 0, duplicates: 0, rulesLearned: 0, rulesUpdated: 0 };

  return db.transaction('rw', [db.transactions, db.batches, db.profiles, db.rules, db.drafts], async () => {
    const now = nowIso();
    const learnExtra: { merchant: string | null; categoryId: null; type: 'transfer'; typeTouched: boolean }[] = [];

    // Segurança: volta a verificar duplicados dentro da transação (por exemplo, duas janelas abertas).
    const accountId = draft.accountId ?? null;
    const taken = new Set(
      (await db.transactions.where('importHash').anyOf(rows.map((r) => r.hash)).toArray())
        .filter((t) => (t.accountId ?? null) === accountId)
        .map((t) => t.importHash as string),
    );
    const toSave = rows.filter((r) => !taken.has(r.hash));
    const duplicates = rows.length - toSave.length;

    const batchId = draft.batchId ?? newId();
    const txs: Transaction[] = toSave.map((r) => ({
      id: newId(),
      accountId,
      share: r.share ?? 1,
      ...(r.counterAccountId ? { counterAccountId: r.counterAccountId } : {}),
      date: r.date,
      completedDate: r.completedDate,
      amount: r.amount,
      currency: r.currency,
      amountBase: r.amountBase,
      fxRate: r.fxRate,
      fxRateDate: r.fxRateDate,
      fxPending: r.fxPending,
      type: r.type,
      categoryId: r.categoryId,
      description: r.description,
      ...(r.originalDescription ? { originalDescription: r.originalDescription } : {}),
      merchant: r.merchant,
      source: 'csv',
      importBatchId: batchId,
      importHash: r.hash,
      classification: {
        confidence: r.confidence,
        level: r.level,
        reason: reasonText(r),
        userCorrected: r.categoryId !== r.suggestedCategoryId,
      },
      createdAt: now,
      updatedAt: now,
    }));
    // Transferências confirmadas: liga as duas pontas (a que já existia passa também a transferência).
    for (let i = 0; i < toSave.length; i++) {
      const r = toSave[i];
      if (!r.pairWith) continue;
      const other = await db.transactions.get(r.pairWith);
      if (!other || other.transferPairId) continue;
      const pairId = newId();
      txs[i] = { ...txs[i], transferPairId: pairId, counterAccountId: other.accountId ?? null };
      await db.transactions.put({ ...other, ...(retypePatch(other, 'transfer') ?? {}), counterAccountId: accountId, transferPairId: pairId, updatedAt: now });
      learnExtra.push({ merchant: other.merchant, categoryId: null, type: 'transfer', typeTouched: true });
    }
    await db.transactions.bulkAdd(txs);

    const prev = await db.batches.get(batchId);
    await db.batches.put({
      id: batchId,
      accountId,
      fileName: draft.fileName,
      profileId: draft.profile.id,
      importedAt: prev?.importedAt ?? now,
      counts: {
        total: draft.totalLines,
        imported: (prev?.counts.imported ?? 0) + txs.length,
        duplicates: (prev?.counts.duplicates ?? 0) + duplicates,
        ignored: prev?.counts.ignored ?? 0,
        errors: draft.errors.length,
      },
    });
    await db.profiles.put({ ...draft.profile, lastAccountId: accountId, updatedAt: now });

    const learned = learn(
      [...toSave.map((r) => ({ merchant: r.merchant, categoryId: r.categoryId, type: r.type, typeTouched: r.typeTouched, typeForced: r.typeForced })), ...learnExtra],
      await db.rules.toArray(),
      now,
      newId,
    );
    if (learned.upserts.length) await db.rules.bulkPut(learned.upserts);

    const done = new Set(rows.map((r) => r.id));
    const remaining = draft.rows.filter((r) => !done.has(r.id));
    const next: ImportDraft = {
      ...draft,
      batchId,
      validated: (draft.validated ?? 0) + txs.length,
      rulesLearned: (draft.rulesLearned ?? 0) + learned.created,
      rows: remaining,
    };
    if (remaining.length === 0) await db.drafts.delete('current');
    else await db.drafts.put(next);

    return {
      draft: next,
      finished: remaining.length === 0,
      imported: txs.length,
      duplicates,
      rulesLearned: learned.created,
      rulesUpdated: learned.upserts.length - learned.created,
    };
  });
}

export interface CloseSummary {
  imported: number;
  duplicates: number;
  rulesLearned: number;
  /** Linhas que sobravam e foram descartadas. */
  discarded: number;
}

/** Fecha a importação: descarta as linhas que sobram e fecha as contagens do lote (se houve validações). */
export async function closeDraft(draft: ImportDraft): Promise<CloseSummary> {
  return db.transaction('rw', [db.batches, db.drafts], async () => {
    const dups = draft.rows.filter((r) => r.origin === 'duplicate').length;
    const others = draft.rows.length - dups;
    let totalDups = dups;
    if (draft.batchId) {
      const b = await db.batches.get(draft.batchId);
      if (b) {
        totalDups += b.counts.duplicates;
        await db.batches.put({ ...b, counts: { ...b.counts, duplicates: totalDups, ignored: b.counts.ignored + others } });
      }
    }
    await db.drafts.delete('current');
    return { imported: draft.validated ?? 0, duplicates: totalDups, rulesLearned: draft.rulesLearned ?? 0, discarded: draft.rows.length };
  });
}

/** Versão em lote de learnFromEdit: uma só transação, cada linha conta como uma confirmação. */
export async function learnFromEdits(items: { merchant: string | null; categoryId: string | null; type: TxType }[]): Promise<void> {
  const list = items.filter((i) => i.merchant);
  if (!list.length) return;
  await db.transaction('rw', db.rules, async () => {
    const rules = await db.rules.toArray();
    const res = learn(list, rules, nowIso(), newId);
    if (res.upserts.length) await db.rules.bulkPut(res.upserts);
  });
}

/** Ao editar a categoria (ou tipo) de uma transação CSV já gravada, a regra do comerciante aprende a correção. */
export async function learnFromEdit(merchant: string | null, categoryId: string | null, type: TxType): Promise<void> {
  if (!merchant) return;
  await db.transaction('rw', db.rules, async () => {
    const rules = await db.rules.toArray();
    const res = learn([{ merchant, categoryId, type }], rules, nowIso(), newId);
    if (res.upserts.length) await db.rules.bulkPut(res.upserts);
  });
}
