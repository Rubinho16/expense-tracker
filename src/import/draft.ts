import type { DraftRow, ImportDraft, ImportProfile, Language, Transaction } from '../data/types';
import { findExistingHashes, listDescriptionRules, listManualTransactions, listRules } from '../data/repository';
import { classify, typeHint } from '../domain/classify';
import { nowIso, todayIso } from '../domain/clock';
import { convertToBase, getQuote } from '../domain/fx';
import { sha256Hex } from '../domain/hash';
import { normalizeMerchant } from '../domain/merchant';
import { parseRows, readTable, type ParsedRow } from './csv';
import { applyDescriptionRules } from './draftOps';

export const FEE_MERCHANT = 'COMISSAO';
const feeLabel = (lang: Language) => (lang === 'en' ? 'Fee' : 'Comissão');

const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

function possibleManualDuplicate(row: { amount: number; currency: string; date: string }, manual: Transaction[]): string | null {
  const hit = manual.find((m) => m.currency === row.currency && Math.abs(m.amount - row.amount) < 0.005 && dayDiff(m.date, row.date) <= 2);
  return hit?.id ?? null;
}

export interface BuildArgs {
  fileName: string;
  text: string;
  profile: ImportProfile;
  language: Language;
  today?: string;
}

/**
 * Lê o CSV, classifica cada linha e devolve o rascunho. NÃO grava nada na base de dados
 * (o rascunho só é guardado pelo ecrã de validação, e as transações só em acceptDraft).
 */
export async function buildDraft(args: BuildArgs): Promise<ImportDraft> {
  const { profile } = args;
  const today = args.today ?? todayIso();
  const table = readTable(args.text, profile.delimiter);
  const parsed = parseRows(table, profile);
  const rules = await listRules();
  const manual = await listManualTransactions();
  const hasTypeColumn = !!profile.columnMap.type;
  const ignoreStates = new Set(profile.options.ignoreStates.map((s) => s.toUpperCase()));

  // Hashes (com contador para linhas idênticas no mesmo ficheiro).
  const seen = new Map<string, number>();
  const hashed: { row: ParsedRow; hash: string; feeHash: string }[] = [];
  for (const row of parsed.rows) {
    const n = (seen.get(row.hashKey) ?? 0) + 1;
    seen.set(row.hashKey, n);
    const base = n === 1 ? row.hashKey : `${row.hashKey}#${n}`;
    hashed.push({ row, hash: await sha256Hex(base), feeHash: await sha256Hex(`${base}|fee`) });
  }
  const existing = await findExistingHashes(hashed.flatMap((h) => [h.hash, h.feeHash]));

  const rows: DraftRow[] = [];
  const makeRow = async (
    p: ParsedRow,
    o: { id: string; isFee: boolean; description: string; merchant: string; amount: number; hash: string },
  ): Promise<DraftRow> => {
    const hint = o.isFee
      ? { type: 'expense' as const, forced: false, known: true, raw: null }
      : typeHint(p.typeRaw, o.amount, profile.options.transferTypes, hasTypeColumn);
    const c = classify({ merchant: o.merchant, amount: o.amount, hint }, rules);
    const quote = await getQuote(p.currency, p.date, today);
    const origin: DraftRow['origin'] = existing.has(o.hash) ? 'duplicate' : p.state && ignoreStates.has(p.state) ? 'ignored' : 'ok';
    return {
      id: o.id,
      line: p.line,
      origin,
      included: origin === 'ok',
      isFee: o.isFee,
      date: p.date,
      completedDate: p.completedDate,
      description: o.description,
      merchant: o.merchant,
      amount: o.amount,
      fee: o.isFee ? 0 : p.fee,
      currency: p.currency,
      amountBase: convertToBase(o.amount, quote.rate),
      fxRate: quote.rate,
      fxRateDate: quote.rateDate,
      fxPending: quote.pending,
      typeRaw: p.typeRaw,
      state: p.state,
      type: c.type,
      typeForced: c.typeForced,
      typeTouched: false,
      categoryId: c.categoryId,
      suggestedCategoryId: c.categoryId,
      confidence: c.confidence,
      level: c.level,
      reason: c.reason,
      hash: o.hash,
      possibleManualDuplicateId: origin === 'ok' && !o.isFee ? possibleManualDuplicate({ amount: o.amount, currency: p.currency, date: p.date }, manual) : null,
    };
  };

  for (const { row, hash, feeHash } of hashed) {
    rows.push(
      await makeRow(row, { id: `r${row.line}`, isFee: false, description: row.description, merchant: normalizeMerchant(row.description), amount: row.amount, hash }),
    );
    if (row.fee > 0 && profile.options.feeHandling === 'separate-expense') {
      rows.push(
        await makeRow(row, {
          id: `r${row.line}f`,
          isFee: true,
          description: `${feeLabel(args.language)}: ${row.description}`,
          merchant: FEE_MERCHANT,
          amount: -row.fee,
          hash: feeHash,
        }),
      );
    }
  }

  const draft: ImportDraft = {
    id: 'current',
    fileName: args.fileName,
    profileId: profile.id,
    profile,
    createdAt: nowIso(),
    totalLines: parsed.totalLines,
    rows,
    errors: parsed.errors,
    warnings: parsed.warnings,
  };
  // Regras de descrição: substituem a descrição (e o comerciante) antes da validação.
  return applyDescriptionRules(draft, await listDescriptionRules(), rules);
}
