import { db } from '../data/db';
import { newId } from '../data/repository';
import type { DraftRow, ImportBatch, ImportDraft, Transaction, TxType } from '../data/types';
import { nowIso } from '../domain/clock';
import { learn } from '../domain/learning';
import { needsCategory } from './draftOps';

export interface AcceptSummary {
  imported: number;
  /** Importadas sem categoria (stand-by), para classificar mais tarde. */
  standby: number;
  duplicatesIgnored: number;
  ignored: number;
  errors: number;
  rulesLearned: number;
  rulesUpdated: number;
}

export class UnclassifiedError extends Error {
  constructor(public count: number) {
    super('UNCLASSIFIED');
  }
}

/**
 * Passo 6 e 7 do fluxo: grava tudo de uma vez (atómico) e aprende com as decisões.
 * `reasonText` converte o motivo estruturado da linha em texto legível (no idioma atual).
 */
export async function acceptDraft(
  draft: ImportDraft,
  reasonText: (r: DraftRow) => string,
  opts: { allowUnclassified?: boolean } = {},
): Promise<AcceptSummary> {
  // Linhas sem categoria só entram se o utilizador escolheu deixá-las em stand-by.
  const blocking = draft.rows.filter(needsCategory).length;
  if (blocking > 0 && !opts.allowUnclassified) throw new UnclassifiedError(blocking);

  return db.transaction('rw', [db.transactions, db.batches, db.profiles, db.rules, db.drafts], async () => {
    const now = nowIso();
    const included = draft.rows.filter((r) => r.included);

    // Segurança: volta a verificar duplicados dentro da transação (por exemplo, duas janelas abertas).
    const taken = new Set(
      (await db.transactions.where('importHash').anyOf(included.map((r) => r.hash)).toArray()).map((t) => t.importHash as string),
    );
    const toSave = included.filter((r) => !taken.has(r.hash));
    const lateDuplicates = included.length - toSave.length;

    const batchId = newId();
    const txs: Transaction[] = toSave.map((r) => ({
      id: newId(),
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
    await db.transactions.bulkAdd(txs);

    const duplicates = draft.rows.filter((r) => r.origin === 'duplicate' && !r.included).length + lateDuplicates;
    const ignored = draft.rows.filter((r) => !r.included && r.origin !== 'duplicate').length;
    const batch: ImportBatch = {
      id: batchId,
      fileName: draft.fileName,
      profileId: draft.profile.id,
      importedAt: now,
      counts: { total: draft.totalLines, imported: txs.length, duplicates, ignored, errors: draft.errors.length },
    };
    await db.batches.add(batch);
    await db.profiles.put({ ...draft.profile, updatedAt: now });

    const rules = await db.rules.toArray();
    const learned = learn(
      toSave.map((r) => ({ merchant: r.merchant, categoryId: r.categoryId, type: r.type, typeTouched: r.typeTouched, typeForced: r.typeForced })),
      rules,
      now,
      newId,
    );
    if (learned.upserts.length) await db.rules.bulkPut(learned.upserts);
    await db.drafts.delete('current');

    return {
      imported: txs.length,
      standby: toSave.filter(needsCategory).length,
      duplicatesIgnored: duplicates,
      ignored,
      errors: draft.errors.length,
      rulesLearned: learned.created,
      rulesUpdated: learned.upserts.length - learned.created,
    };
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
