import { usesCategory, type DraftRow, type ImportDraft, type ImportProfile, type Language, type Transaction } from '../data/types';
import { findExistingHashes, hashesInOtherAccounts, listAccounts, listCategories, listDescriptionRules, listManualTransactions, listRules, listTransactions } from '../data/repository';
import { categoryLabel, resolveCategoryName } from '../domain/categories';
import { findPartner, pairableAccountIds } from '../domain/pairs';
import { classify, typeHint } from '../domain/classify';
import { daysApart, nowIso, todayIso } from '../domain/clock';
import { convertToBase, getQuote } from '../domain/fx';
import { sha256Hex } from '../domain/hash';
import { normalizeMerchant } from '../domain/merchant';
import { parseRows, readTable, type ParsedRow, type RawTable } from './csv';
import { applyDescriptionRules } from './draftOps';

export const FEE_MERCHANT = 'COMISSAO';
const feeLabel = (lang: Language) => (lang === 'en' ? 'Fee' : 'Comissão');

/** Possível duplicado: mesmo montante e moeda, com datas a ±2 dias. */
const DUP_MAX_DAYS = 2;

/** Índice por moeda e montante, para procurar possíveis duplicados depressa (ficheiros com milhares de linhas). */
function duplicateIndex(txs: Transaction[]): Map<string, Transaction[]> {
  const m = new Map<string, Transaction[]>();
  for (const t of txs) {
    const k = `${t.currency}|${t.amount.toFixed(2)}`;
    const list = m.get(k);
    if (list) list.push(t);
    else m.set(k, [t]);
  }
  return m;
}

function possibleDuplicate(row: { amount: number; currency: string; date: string }, index: Map<string, Transaction[]>): string | null {
  const hit = index.get(`${row.currency}|${row.amount.toFixed(2)}`)?.find((m) => daysApart(m.date, row.date) <= DUP_MAX_DAYS);
  return hit?.id ?? null;
}

export interface BuildArgs {
  fileName: string;
  /** CSV em texto, ou uma tabela já lida (Excel). */
  text?: string;
  table?: RawTable;
  profile: ImportProfile;
  /** Conta para onde se importa (null = sem conta). Os duplicados procuram-se só nesta conta. */
  accountId?: string | null;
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
  const table = args.table ?? readTable(args.text ?? '', profile.delimiter);
  const parsed = parseRows(table, profile);
  const rules = await listRules();
  const categories = await listCategories();
  const catById = new Map(categories.map((c) => [c.id, c]));
  // Revolut: só se compara com as transações manuais. Outros ficheiros (outro Excel, outro banco) podem
  // repetir transações já importadas, por isso compara-se com todas.
  const duplicateScope: 'manual' | 'all' = profile.id === 'revolut' ? 'manual' : 'all';
  const accountId = args.accountId ?? null;
  const account = accountId ? (await listAccounts()).find((a) => a.id === accountId) : undefined;
  const share = account?.share ?? 1;
  const incomingAs = account?.incomingAs ?? 'income';
  const dupIndex = duplicateIndex(
    duplicateScope === 'manual' ? (await listManualTransactions()).filter((t) => (t.accountId ?? null) === accountId) : await listTransactions(),
  );
  const appTypes = profile.options.typeValues === 'app';
  const hasTypeColumn = !!profile.columnMap.type && !appTypes;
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
  const existing = await findExistingHashes(hashed.flatMap((h) => [h.hash, h.feeHash]), accountId);
  // Ficheiro já importado noutra conta? (provavelmente escolheu-se a conta errada)
  const otherAccountMatches = await hashesInOtherAccounts(hashed.map((h) => h.hash), accountId);

  const rows: DraftRow[] = [];
  const makeRow = async (
    p: ParsedRow,
    o: { id: string; isFee: boolean; description: string; merchant: string; amount: number; hash: string },
  ): Promise<DraftRow> => {
    const hint = o.isFee
      ? { type: 'expense' as const, forced: false, known: true, raw: null }
      : typeHint(p.typeRaw, o.amount, profile.options.transferTypes, hasTypeColumn);
    let c = classify({ merchant: o.merchant, amount: o.amount, hint }, rules);
    // Tipo indicado no ficheiro (modo 'app').
    const explicit = o.isFee ? null : (p.typeExplicit ?? null);
    if (explicit && !usesCategory(explicit)) {
      c = { type: explicit, typeForced: true, categoryId: null, confidence: 0.9, level: 'high', reason: { key: 'reason.typeOnly', params: { type: p.typeRaw ?? explicit } } };
    } else if (explicit) {
      c = { ...c, type: explicit };
    }
    // Categoria indicada no ficheiro.
    let fileCategory: DraftRow['fileCategory'];
    if (!o.isFee && (!explicit || usesCategory(explicit))) {
      const r = resolveCategoryName(categories, p.categoryName, p.subcategoryName);
      if (r && 'id' in r) {
        c = { ...c, categoryId: r.id, confidence: 1, level: 'high', reason: { key: 'reason.fromFile', params: { name: categoryLabel(catById, r.id) } } };
      } else if (r) {
        fileCategory = r.missing;
        c = { ...c, categoryId: null, confidence: 0.2, level: 'low', reason: { key: 'reason.fileMissing', params: { name: r.missing.sub ? `${r.missing.name} › ${r.missing.sub}` : r.missing.name } } };
      }
    }
    // Tipo do ficheiro que a app não conhece: fica por decidir (não é validada até o utilizador escolher).
    const unknownType = o.isFee ? null : (p.typeUnknown ?? null);
    if (unknownType) c = { ...c, confidence: 0.2, level: 'low', reason: { key: 'reason.unknownFileType', params: { type: unknownType } } };
    // Dinheiro que entra (não é reembolso nem tipo imposto pelo ficheiro/CSV): segue a opção da conta.
    let incomingAsk = false;
    const incoming = !o.isFee && !unknownType && o.amount > 0 && !c.typeForced && !explicit && c.type !== 'expense';
    if (incoming && incomingAs === 'transfer') {
      c = { ...c, type: 'transfer', categoryId: null, confidence: 0.9, level: 'high', reason: { key: 'reason.accountIncoming' } };
    } else if (incoming && incomingAs === 'ask') {
      incomingAsk = true;
      c = { ...c, confidence: 0.2, level: 'low', reason: { key: 'reason.incomingAsk' } };
    }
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
      typeTouched: !!explicit,
      categoryId: c.categoryId,
      suggestedCategoryId: c.categoryId,
      confidence: c.confidence,
      level: c.level,
      reason: c.reason,
      hash: o.hash,
      ...(unknownType ? { typeRawUnknown: unknownType } : {}),
      ...(incomingAsk ? { incomingAsk: true } : {}),
      share,
      possibleManualDuplicateId: origin === 'ok' && !o.isFee ? possibleDuplicate({ amount: o.amount, currency: p.currency, date: p.date }, dupIndex) : null,
      ...(fileCategory ? { fileCategory } : {}),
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

  // Transações iguais (mesma data, montante e moeda): pergunta sempre se são duplicadas.
  // As linhas exatamente iguais às já importadas (mesmo texto no ficheiro) continuam a ser reconhecidas sozinhas.
  {
    const key = (x: { date: string; currency: string; amount: number }) => `${x.date}|${x.currency}|${x.amount.toFixed(2)}`;
    const known = new Map<string, Transaction>();
    for (const t of await listTransactions()) if ((t.accountId ?? null) === accountId && !known.has(key(t))) known.set(key(t), t);
    const inFile = new Map<string, number>();
    const candidates = rows.filter((r) => !r.isFee && r.origin === 'ok');
    for (const r of candidates) inFile.set(key(r), (inFile.get(key(r)) ?? 0) + 1);
    for (const r of candidates) {
      const hit = known.get(key(r));
      const same = (inFile.get(key(r)) ?? 1) - 1;
      if (hit || same > 0) r.dupAsk = { txId: hit?.id ?? null, sameInFile: same };
    }
  }

  // Transferências entre contas: procura a outra ponta já registada noutra conta.
  const accounts = await listAccounts();
  const pairable = pairableAccountIds(accounts);
  if (accountId && pairable.has(accountId)) {
    const candidates = (await listTransactions()).filter((t) => t.accountId && pairable.has(t.accountId) && t.accountId !== accountId && !t.transferPairId && t.type !== 'investment');
    const taken = new Set<string>();
    for (const r of rows) {
      if (r.isFee || r.origin !== 'ok' || r.typeRawUnknown || r.type === 'investment') continue;
      const partner = findPartner(r, accountId, candidates, taken);
      if (partner) {
        taken.add(partner.id);
        r.pairSuggestion = { txId: partner.id, accountId: partner.accountId as string };
      }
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
    duplicateScope,
    accountId,
    ...(otherAccountMatches.length ? { otherAccountMatches } : {}),
  };
  // Regras de descrição: substituem a descrição (e o comerciante) antes da validação.
  return applyDescriptionRules(draft, await listDescriptionRules(), rules);
}
