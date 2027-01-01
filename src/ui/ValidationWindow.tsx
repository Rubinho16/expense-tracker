import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t, tn, getLanguage, type Key } from '../i18n';
import { TX_TYPES, type Account, type CategoryRule, type DraftRow, type ImportDraft, type Transaction } from '../data/types';
import { categoryUsageCounts, createCategory, deleteDraft, listCategories, listRules, listTransactions, saveDraft, upsertDescriptionRule } from '../data/repository';
import { suggestSubEmoji, suggestUniqueEmoji } from '../domain/emoji';
import { COLORS } from './categoryDefaults';
import { formatMoney } from '../domain/money';
import { closeDraft, commitRows, isValidatable } from '../import/accept';
import {
  acceptPairs, answerDups, answerIncoming, copyClassification, dupRows, dupSuggestion, similarToValidate, applyTypeMapping, dismissPairs, pairSuggestions, csvDescription, incomingRows, incomingSuggestion, effectiveLevel, filterRows, guessKind, missingCategories, unknownTypes, type FileKind, needsCategory, renameRows, resolveFileCategories, sameDescriptionRows, setCategory,
  setCounterAccount, setIncluded, setType, similarRows, stats,
  type Filter,
} from '../import/draftOps';
import { bumpData, refreshCategories, showToast, useApp } from './store';
import { CategoryChips } from './CategoryChips';
import { ClearableInput } from './ClearableInput';
import { categoryLabel } from '../domain/categories';
import { myAmount, myBase, shareOf } from '../domain/share';
import { reasonText } from './reason';
import { buildDescIndex, suggestDescriptions, type DescEntry } from '../domain/descSuggest';
import { Sheet } from './Sheet';
import { AccountPicker } from './AccountPicker';

const LEVEL_ICON = { high: '✅', medium: '🟡', low: '🔴' } as const;

function draft0Account(d: ImportDraft, accounts: Account[]): Account | undefined {
  return d.accountId ? accounts.find((a) => a.id === d.accountId) : undefined;
}
const TYPES = TX_TYPES;
/** Linhas mostradas de cada vez (ficheiros com milhares de linhas). */
const PAGE = 200;

interface Summary {
  imported: number;
  dups: number;
  rules: number;
}

/**
 * A importação é uma "caixa" à parte: cada linha tem o seu botão Validar, que a passa para a lista geral
 * de transações. As que não forem validadas ficam aqui em stand-by (o rascunho é persistente).
 */
export function ValidationWindow(props: { initial: ImportDraft; onFinished: () => void; onExit: () => void }) {
  const { categories, accounts } = useApp();
  const accName = (id: string | null) => (id ? (accounts.find((a) => a.id === id)?.name ?? '?') : t('acc.none'));
  const thisAcc = draft0Account(props.initial, accounts);
  const lang = getLanguage();
  const [draft, setDraft] = useState(props.initial);
  const [filter, setFilter] = useState<Filter>('review');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string[] | null>(null);
  const [similar, setSimilar] = useState<{ ids: string[]; categoryId: string; merchant: string } | null>(null);
  /** Sugestão de categoria para as semelhantes, mostrada quando se fecha a ficha sem validar. */
  const pendingSimilar = useRef<{ ids: string[]; categoryId: string; merchant: string } | null>(null);
  /** Depois de validar uma linha: validar também as semelhantes? */
  const [simValidate, setSimValidate] = useState<{ ids: string[]; row: DraftRow } | null>(null);
  const [openReasons, setOpenReasons] = useState<Set<string>>(new Set());
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [catRules, setCatRules] = useState<CategoryRule[]>([]);
  const [descText, setDescText] = useState('');
  const [asRule, setAsRule] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  // Descrições já usadas nas transações, para sugerir ao renomear.
  const [descIndex, setDescIndex] = useState<DescEntry[]>([]);
  useEffect(() => {
    void listTransactions().then((txs) => setDescIndex(buildDescIndex(txs)));
  }, []);

  // Rascunho persistente: guarda depois de cada alteração e ao sair da página.
  const finished = useRef(false);
  const latest = useRef(draft);
  latest.current = draft;
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const h = setTimeout(() => !finished.current && void saveDraft(draft), 300);
    return () => clearTimeout(h);
  }, [draft]);
  useEffect(() => {
    const flush = () => !finished.current && void saveDraft(latest.current);
    const onVis = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', flush);
    };
  }, []);
  useEffect(() => {
    categoryUsageCounts().then(setCounts);
    void listRules().then(setCatRules);
  }, []);

  const s = useMemo(() => stats(draft), [draft]);
  const rows = useMemo(() => filterRows(draft, filter), [draft, filter]);
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const byId = useMemo(() => new Map(draft.rows.map((r) => [r.id, r])), [draft]);
  const validatable = useMemo(() => draft.rows.filter(isValidatable), [draft]);
  const missing = useMemo(() => missingCategories(draft), [draft]);
  const unknown = useMemo(() => unknownTypes(draft), [draft]);
  const incoming = useMemo(() => incomingRows(draft), [draft]);
  const pairs = useMemo(() => pairSuggestions(draft), [draft]);
  const dups = useMemo(() => dupRows(draft), [draft]);
  const [dupAnswers, setDupAnswers] = useState<Record<string, boolean>>({});
  const dupAnswerOf = (r: DraftRow) => dupAnswers[r.id] ?? dupSuggestion(r);
  const [pairOff, setPairOff] = useState<Set<string>>(new Set());
  const [partners, setPartners] = useState<Map<string, Transaction>>(new Map());
  useEffect(() => {
    if (pairs.length || dups.length) void listTransactions().then((txs) => setPartners(new Map(txs.map((x) => [x.id, x]))));
  }, [pairs.length, dups.length]);
  const [answers, setAnswers] = useState<Record<string, { kind: 'income' | 'transfer'; from: string | null }>>({});
  const answerOf = (r: DraftRow) => answers[r.id] ?? { kind: incomingSuggestion(r), from: null };
  const [kinds, setKinds] = useState<Record<string, FileKind>>({});
  const kindOf = (v: string) => kinds[v] ?? guessKind(v);
  const shownRows = rows.slice(0, limit);
  useEffect(() => setLimit(PAGE), [filter]);

  /** Cria as categorias do ficheiro que faltam (principais primeiro) e classifica as linhas com elas. */
  const createMissing = async () => {
    if (busy) return;
    setBusy(true);
    try {
      let cats = await listCategories();
      let colorIdx = cats.filter((c) => !c.parentId).length;
      const findTop = (name: string) => cats.find((c) => !c.parentId && c.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());
      for (const m of missing) {
        let top = findTop(m.name);
        if (!top) {
          top = await createCategory({ name: m.name, icon: suggestUniqueEmoji(m.name, cats.map((c) => c.icon)) ?? '🏷️', color: COLORS[colorIdx++ % COLORS.length] });
          cats = [...cats, top];
        }
        if (m.sub && !cats.some((c) => c.parentId === top!.id && c.name.trim().toLocaleLowerCase() === m.sub!.trim().toLocaleLowerCase())) {
          const sub = await createCategory({ name: m.sub, parentId: top.id, icon: suggestSubEmoji(m.sub, cats.map((c) => c.icon), top.icon), color: top.color });
          cats = [...cats, sub];
        }
      }
      await refreshCategories();
      setDraft(resolveFileCategories(draft, await listCategories()));
      showToast(t('v.createdCats'));
    } finally {
      setBusy(false);
    }
  };

  const toggleSel = (id: string) => {
    const n = new Set(selected);
    n.has(id) ? n.delete(id) : n.add(id);
    setSelected(n);
  };
  const toggleReason = (id: string) => {
    const n = new Set(openReasons);
    n.has(id) ? n.delete(id) : n.add(id);
    setOpenReasons(n);
  };

  const chooseCategory = (ids: string[], categoryId: string) => {
    const next = setCategory(draft, ids, categoryId);
    setDraft(next);
    if (ids.length === 1) {
      // A ficha fica aberta (para validar aqui). A sugestão para as semelhantes aparece ao fechar sem validar.
      const row = next.rows.find((r) => r.id === ids[0])!;
      const sim = similarRows(next, row);
      pendingSimilar.current = sim.length ? { ids: sim.map((r) => r.id), categoryId, merchant: row.merchant } : null;
    } else {
      setEditing(null);
      setSelected(new Set());
    }
  };

  /**
   * A descrição escrita na ficha (se mudou). Com a caixa "aplicar às futuras" marcada, cria a regra
   * e aplica-a às outras linhas iguais. Devolve o rascunho com a mudança (ou o mesmo, se nada mudou).
   */
  const withDescription = async (base: ImportDraft, row: DraftRow): Promise<ImportDraft> => {
    const text = descText.trim();
    if (row.isFee || !text || text === row.description) return base;
    const original = csvDescription(row);
    let ids = [row.id];
    let ruleId: string | null = null;
    if (asRule && text !== original) {
      ruleId = (await upsertDescriptionRule(original, text)).id;
      ids = [row.id, ...sameDescriptionRows(base, row).map((r) => r.id)];
    }
    return renameRows(base, ids, text, catRules, ruleId);
  };

  /** Fechar a ficha guarda a descrição escrita (não se perde). */
  const closeEditor = async () => {
    const row = editing?.length === 1 ? byId.get(editing[0]) : undefined;
    setEditing(null);
    if (pendingSimilar.current) setSimilar(pendingSimilar.current);
    pendingSimilar.current = null;
    if (row) {
      const next = await withDescription(draft, row);
      if (next !== draft) setDraft(next);
    }
  };

  /** Valida uma linha (com a descrição escrita) e pergunta se quer validar também as semelhantes (mesmo comerciante). */
  const validateOne = async (id: string) => {
    const row0 = byId.get(id);
    if (!row0) return;
    pendingSimilar.current = null;
    setEditing(null);
    const base = await withDescription(draft, row0);
    const row = base.rows.find((r) => r.id === id) ?? row0;
    const sim = similarToValidate(base, row);
    const ok = await validate([id], base);
    if (ok && sim.length) setSimValidate({ ids: sim.map((r) => r.id), row });
  };

  const openEditor = (ids: string[]) => {
    const row = ids.length === 1 ? byId.get(ids[0]) : undefined;
    setDescText(row ? row.description : '');
    setAsRule(false);
    pendingSimilar.current = null;
    setEditing(ids);
  };

  /** Passa as linhas (já classificadas) para a lista geral. As restantes ficam aqui em stand-by. */
  /** Devolve true se a importação continua (sobram linhas). */
  const validate = async (ids: string[], base: ImportDraft = draft): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      const res = await commitRows(base, ids, (r) => reasonText(r.reason, categories));
      if (res.imported === 0 && res.duplicates === 0) {
        if (base !== draft) setDraft(base);
        return false;
      }
      bumpData();
      void listRules().then(setCatRules);
      setSelected(new Set());
      if (res.finished) {
        finished.current = true; // o rascunho já foi apagado: não voltar a guardá-lo
        setDraft(res.draft);
        setSummary({ imported: res.draft.validated ?? 0, dups: res.duplicates, rules: res.draft.rulesLearned ?? 0 });
        return false;
      }
      latest.current = res.draft;
      setDraft(res.draft);
      const left = stats(res.draft).blocking;
      showToast(
        left > 0
          ? res.imported === 1
            ? t('v.toastValidatedLeftOne', { left })
            : t('v.toastValidatedLeft', { n: res.imported, left })
          : res.imported === 1
            ? t('v.toastValidatedOne')
            : t('v.toastValidated', { n: res.imported }),
      );
      return true;
    } finally {
      setBusy(false);
    }
  };

  /** Fecha a importação: descarta o que sobra (ignoradas, duplicadas ou o que o utilizador não quer). */
  const close = async () => {
    setConfirmFinish(false);
    finished.current = true;
    const sum = await closeDraft(draft);
    bumpData();
    if (sum.imported > 0) setSummary({ imported: sum.imported, dups: sum.duplicates, rules: sum.rulesLearned });
    else props.onFinished();
  };

  /** Sair sem perder nada: grava o rascunho e volta à lista. */
  const leave = async () => {
    finished.current = true;
    await saveDraft(latest.current);
    props.onExit();
  };

  const discardAll = async () => {
    finished.current = true;
    await deleteDraft();
    bumpData();
    props.onFinished();
  };

  const money = (r: DraftRow) => (
    <>
      <span class={r.amount > 0 ? 'pos' : ''}>{formatMoney(myAmount(r), r.currency, lang)}</span>
      {shareOf(r) !== 1 && <span class="muted small-text">{t('share.ofTotal', { total: formatMoney(r.amount, r.currency, lang) })}</span>}
      {r.currency !== 'EUR' && (
        <span class="muted small-text">{r.fxRate > 0 ? `≈ ${formatMoney(myBase(r), 'EUR', lang)}` : '—'}</span>
      )}
    </>
  );

  const counter = (f: Filter, label: Key, n: number, icon: string) => (
    <button class={'counter' + (filter === f ? ' active' : '')} aria-pressed={filter === f} onClick={() => setFilter(filter === f ? 'review' : f)}>
      {icon} {n} {t(label)}
    </button>
  );

  const editRows = editing ? editing.map((id) => byId.get(id)).filter((r): r is DraftRow => !!r) : [];
  const single = editRows.length === 1 ? editRows[0] : null;
  const selectedValidatable = [...selected].filter((id) => byId.has(id) && isValidatable(byId.get(id)!));

  return (
    <main class="screen wide validation">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('v.exit')} title={t('v.exit')} onClick={() => void leave()}>←</button>
        <h1>{t('import.title')}</h1>
        <span class="muted small-text">{thisAcc ? `${thisAcc.icon} ${thisAcc.name} · ` : ''}{draft.fileName}</span>
      </header>

      {draft.otherAccountMatches && draft.otherAccountMatches[0].count >= Math.max(1, Math.ceil(draft.rows.filter((r) => !r.isFee).length / 2)) && (
        <p class="warn" role="status">⚠️ {t('acc.wrongAccount', { n: draft.otherAccountMatches[0].count, name: accName(draft.otherAccountMatches[0].accountId) })}</p>
      )}

      <div class="counters" role="group">
        <button class={'counter' + (filter === 'review' ? ' active' : '')} onClick={() => setFilter('review')}>{s.total} {t('v.lines')}</button>
        {counter('high', 'v.high', s.high, '✅')}
        {counter('medium', 'v.medium', s.medium, '🟡')}
        {counter('low', 'v.low', s.low, '🔴')}
        {counter('ignored', 'v.ignored', s.ignored, '⏭')}
        {counter('duplicates', 'v.dup', s.duplicates, '♻️')}
        {s.possibleDup > 0 && counter('possibleDup', 'v.possibleDups', s.possibleDup, '🔍')}
        {counter('errors', 'v.errors', s.errors, '⚠️')}
        {(draft.validated ?? 0) > 0 && <span class="counter static">✔ {t('v.validatedChip', { n: draft.validated ?? 0 })}</span>}
      </div>

      {draft.warnings.map((w) => (
        <p key={`${w.fromLine}-${w.toLine}`} class="warn" role="status">
          ⚠️ {t('v.warning', { from: w.fromDate, to: w.toDate, currency: w.currency })}
        </p>
      ))}

      {dups.length > 0 && (
        <section class="card missing-cats dup-ask" role="status">
          <p><strong>{tn('dup.question', dups.length)}</strong></p>
          {dups.slice(0, 30).map((r) => {
            const o = r.dupAsk!.txId ? partners.get(r.dupAsk!.txId) : undefined;
            return (
              <div key={r.id} class="kind-row dup-row">
                <span class="grow">
                  <span class="block">{r.description}</span>
                  <span class="muted small-text">
                    {r.date} · {formatMoney(r.amount, r.currency, lang)} ·{' '}
                    {r.dupAsk!.txId ? t('dup.matchTx', { desc: o?.description || '—' }) : tn('dup.matchFile', r.dupAsk!.sameInFile)}
                  </span>
                </span>
                <select aria-label={r.description} value={dupAnswerOf(r) ? 'yes' : 'no'} onChange={(e) => setDupAnswers({ ...dupAnswers, [r.id]: e.currentTarget.value === 'yes' })}>
                  <option value="no">{t('dup.no')}</option>
                  <option value="yes">{t('dup.yes')}</option>
                </select>
              </div>
            );
          })}
          {dups.length > 30 && <p class="muted small-text">…</p>}
          <button
            class="btn primary small"
            onClick={() => {
              setDraft(answerDups(draft, Object.fromEntries(dups.slice(0, 30).map((r) => [r.id, dupAnswerOf(r)]))));
              setDupAnswers({});
            }}
          >
            {t('dup.apply')}
          </button>
          <button
            class="btn small dup-none"
            onClick={() => {
              setDraft(answerDups(draft, Object.fromEntries(dups.map((r) => [r.id, false]))));
              setDupAnswers({});
            }}
          >
            {tn('dup.noneAll', dups.length)}
          </button>
        </section>
      )}

      {pairs.length > 0 && (
        <section class="card missing-cats pair-ask" role="status">
          <p><strong>{tn('pairs.question', pairs.length)}</strong></p>
          {pairs.slice(0, 30).map((r) => {
            const o = partners.get(r.pairSuggestion!.txId);
            return (
              <label key={r.id} class="switch pair-line">
                <input
                  type="checkbox"
                  checked={!pairOff.has(r.id)}
                  onChange={(e) => {
                    const n = new Set(pairOff);
                    e.currentTarget.checked ? n.delete(r.id) : n.add(r.id);
                    setPairOff(n);
                  }}
                />
                <span>
                  <span class="block">{r.description} · {formatMoney(r.amount, r.currency, lang)}</span>
                  <span class="muted small-text">
                    {t(r.amount > 0 ? 'pairs.fromLine' : 'pairs.toLine', { name: accName(r.pairSuggestion!.accountId) })}
                    {o ? ` · ${o.description || '—'} · ${o.date}` : ''}
                  </span>
                </span>
              </label>
            );
          })}
          <div class="seg">
            <button
              class="btn primary small"
              onClick={() => {
                const shown = pairs.slice(0, 30);
                const yes = shown.filter((r) => !pairOff.has(r.id)).map((r) => r.id);
                const no = shown.filter((r) => pairOff.has(r.id)).map((r) => r.id);
                setDraft(dismissPairs(acceptPairs(draft, yes), no));
                setPairOff(new Set());
              }}
            >
              {t('pairs.confirm')}
            </button>
            <button class="btn small" onClick={() => setDraft(dismissPairs(draft, pairs.map((r) => r.id)))}>{t('pairs.notTransfers')}</button>
          </div>
        </section>
      )}

      {incoming.length > 0 && (
        <section class="card missing-cats incoming-ask" role="status">
          <p><strong>{tn('incoming.question', incoming.length)}</strong></p>
          {incoming.slice(0, 30).map((r) => {
            const a = answerOf(r);
            return (
              <div key={r.id} class="kind-row incoming-row">
                <span class="grow">
                  <span class="block">{r.description}</span>
                  <span class="muted small-text">{r.date} · {formatMoney(r.amount, r.currency, lang)}</span>
                </span>
                <select aria-label={r.description} value={a.kind} onChange={(e) => setAnswers({ ...answers, [r.id]: { ...a, kind: e.currentTarget.value as 'income' | 'transfer' } })}>
                  <option value="transfer">{t('incoming.isTransfer')}</option>
                  <option value="income">{t('incoming.isIncome')}</option>
                </select>
                {a.kind === 'transfer' && accounts.length > 1 && (
                  <select aria-label={t('incoming.from')} value={a.from ?? ''} onChange={(e) => setAnswers({ ...answers, [r.id]: { ...a, from: e.currentTarget.value || null } })}>
                    <option value="">{t('incoming.fromUnknown')}</option>
                    {accounts.filter((x) => x.id !== draft.accountId).map((x) => (
                      <option key={x.id} value={x.id}>{t('incoming.fromAccount', { name: `${x.icon} ${x.name}` })}</option>
                    ))}
                  </select>
                )}
              </div>
            );
          })}
          {incoming.length > 30 && <p class="muted small-text">…</p>}
          <button class="btn primary small" onClick={() => setDraft(answerIncoming(draft, Object.fromEntries(incoming.slice(0, 30).map((r) => [r.id, answerOf(r)])), categories))}>
            {t('v.applyTypes')}
          </button>
        </section>
      )}

      {unknown.length > 0 && (
        <section class="card missing-cats unknown-types" role="status">
          <p><strong>{t('v.unknownTypesTitle')}</strong></p>
          <p class="muted small-text">{t('v.unknownTypesHint')}</p>
          {unknown.map((u) => (
            <label key={u.value} class="kind-row">
              <span>{t('v.unknownTypeLine', { value: u.value, n: u.count })}</span>
              <select value={kindOf(u.value)} onChange={(e) => setKinds({ ...kinds, [u.value]: e.currentTarget.value as FileKind })}>
                <option value="expense">{t('type.expense')}</option>
                <option value="income">{t('type.income')}</option>
                <option value="investment">{t('type.investment')}</option>
                <option value="transfer">{t('type.transfer')}</option>
                <option value="refund">{t('type.refund')}</option>
              </select>
            </label>
          ))}
          <button
            class="btn primary small"
            onClick={() => setDraft(applyTypeMapping(draft, Object.fromEntries(unknown.map((u) => [u.value, kindOf(u.value)])), categories))}
          >
            {t('v.applyTypes')}
          </button>
        </section>
      )}

      {missing.length > 0 && (
        <section class="card missing-cats" role="status">
          <p>{missing.length === 1 ? t('v.missingCatsOne') : t('v.missingCatsMany', { n: missing.length })}</p>
          <ul>
            {missing.slice(0, 12).map((m) => (
              <li key={m.name + '|' + (m.sub ?? '')}>{t('v.missingCatLine', { name: m.sub ? `${m.name} › ${m.sub}` : m.name, n: m.count })}</li>
            ))}
            {missing.length > 12 && <li>…</li>}
          </ul>
          <button class="btn primary small" disabled={busy} onClick={() => void createMissing()}>{t('v.createCats')}</button>
        </section>
      )}

      {selected.size > 0 && (
        <div class="bulkbar" role="toolbar">
          <strong>{t('v.selected', { n: selected.size })}</strong>
          <button class="btn small primary" disabled={busy || selectedValidatable.length === 0} onClick={() => void validate(selectedValidatable)}>
            ✓ {t('v.validateSelected', { n: selectedValidatable.length })}
          </button>
          <button class="btn small" onClick={() => openEditor([...selected])}>{t('v.bulkCategory')}</button>
          <button class="btn small" onClick={() => openEditor([...selected])}>{t('v.bulkType')}</button>
          <button class="btn small" onClick={() => { setDraft(setIncluded(draft, [...selected], false)); setSelected(new Set()); }}>
            {t('v.bulkIgnore')}
          </button>
          <button class="btn small" onClick={() => setSelected(new Set())}>{t('v.clear')}</button>
        </div>
      )}

      {filter === 'errors' ? (
        <ul class="list">
          {draft.errors.map((e) => (
            <li key={e.line} class="err-row">
              <strong>{t('v.line', { n: e.line })}</strong> · {t(`err.${e.reason}` as Key)}
              <div class="muted small-text mono">{e.raw}</div>
            </li>
          ))}
          {draft.errors.length === 0 && <li class="err-row muted">{t('v.noRows')}</li>}
        </ul>
      ) : (
        <>
          {rows.length > 0 && (
            <div class="selectall">
              <label>
                <input
                  type="checkbox"
                  checked={rows.every((r) => selected.has(r.id))}
                  onChange={(e) => setSelected(e.currentTarget.checked ? new Set(rows.map((r) => r.id)) : new Set())}
                />{' '}
                {t('v.selectAll')}
              </label>
            </div>
          )}
          <ul class="vlist">
            {shownRows.map((r) => {
              const lv = effectiveLevel(r);
              const cat = r.categoryId ? catById.get(r.categoryId) : undefined;
              return (
                <li key={r.id} class={`vrow lv-${lv}` + (r.included ? '' : ' off')}>
                  <input type="checkbox" class="v-check" aria-label={r.description} checked={selected.has(r.id)} onChange={() => toggleSel(r.id)} />
                  <span class="v-date">{r.date}</span>
                  <span class="v-desc">
                    <button class="v-title link" onClick={() => openEditor([r.id])}>{r.description}</button>
                    {r.originalDescription && (
                      <span class="muted small-text renamed">✎ {t('v.original', { text: r.originalDescription })}{r.descriptionRuleId ? ` · ${t('v.byRule')}` : ''}</span>
                    )}
                    <span class="muted small-text">{r.merchant}</span>
                    {r.pairWith && <span class="badge pairb">🔗 {t(r.amount > 0 ? 'pairs.fromLine' : 'pairs.toLine', { name: accName(r.counterAccountId ?? null) })}</span>}
                    {r.dupAsk && <span class="badge warnb">🔍 {t('dup.pill')}</span>}
                    {!r.dupAsk && r.possibleManualDuplicateId && (
                      <span class="badge warnb">{draft.duplicateScope === 'all' ? t('v.possibleDupAny') : t('v.possibleDup')}</span>
                    )}
                  </span>
                  <span class="v-amount">{money(r)}</span>
                  <span class="v-pills">
                    <button class={'pill' + (r.typeRawUnknown || r.incomingAsk ? ' missing' : '')} onClick={() => openEditor([r.id])} aria-label={t('v.type')}>
                      {r.typeRawUnknown ? t('v.typeUnknown', { value: r.typeRawUnknown }) : r.incomingAsk ? t('incoming.pill') : t(`type.${r.type}` as Key)}
                    </button>
                    <button class={'pill cat' + (needsCategory(r) ? ' missing' : '')} onClick={() => openEditor([r.id])} aria-label={t('v.category')}>
                      {cat
                        ? `${cat.icon} ${categoryLabel(catById, cat.id)}`
                        : r.type === 'transfer'
                          ? '↔'
                          : r.type === 'investment'
                            ? '📈'
                          : r.fileCategory
                            ? t('v.fileCategory', { name: r.fileCategory.sub ? `${r.fileCategory.name} › ${r.fileCategory.sub}` : r.fileCategory.name })
                            : t('v.noCategory')}
                    </button>
                    <button class={`pill badge lv-${lv}`} onClick={() => toggleReason(r.id)} aria-expanded={openReasons.has(r.id)}>
                      {LEVEL_ICON[lv]} {t(`level.${lv}` as Key)}
                    </button>
                    <span class="v-actions">
                      {r.included && (
                        <button
                          class="pill validate"
                          disabled={busy || needsCategory(r)}
                          title={needsCategory(r) ? t('v.validateNeedsCategory') : undefined}
                          onClick={() => void validateOne(r.id)}
                        >
                          ✓ {t('v.validate')}
                        </button>
                      )}
                      {(r.origin !== 'ok' || !r.included) && (
                        <button class="pill" onClick={() => setDraft(setIncluded(draft, [r.id], !r.included))}>
                          {r.included ? t('v.exclude') : t('v.include')}
                        </button>
                      )}
                    </span>
                  </span>
                  {openReasons.has(r.id) && <span class="v-reason">{reasonText(r.reason, categories)}</span>}
                </li>
              );
            })}
          </ul>
          {rows.length > limit && (
            <button class="btn more-btn" onClick={() => setLimit(limit + PAGE)}>{t('v.more', { n: rows.length - limit })}</button>
          )}
          {rows.length === 0 && <p class="muted">{t('v.noRows')}</p>}
        </>
      )}

      <footer class="vfooter">
        <button class="btn" onClick={() => setConfirmCancel(true)} disabled={busy}>{t('v.cancel')}</button>
        <div class="vaccept">
          {s.blocking > 0 && (
            <span class="muted small-text" role="status">
              {s.blocking === 1 ? t('v.missingOne') : t('v.missingMany', { n: s.blocking })}
            </span>
          )}
          {validatable.length > 0 || s.included > 0 ? (
            <button class="btn primary" disabled={busy || validatable.length === 0} onClick={() => void validate(validatable.map((r) => r.id))}>
              ✓ {t('v.validateAll', { n: validatable.length })}
            </button>
          ) : (
            <button class="btn primary" disabled={busy} onClick={() => setConfirmFinish(true)}>
              {t('v.finish')}
            </button>
          )}
        </div>
      </footer>

      {editing && editRows.length > 0 && (
        <Sheet title={single ? single.description : t('v.selected', { n: editRows.length })} onClose={closeEditor}>
          <div class="form">
            {single && (
              <p class="muted small-text">
                {single.date} · {formatMoney(single.amount, single.currency, lang)} · {reasonText(single.reason, categories)}
              </p>
            )}
            {single && !single.isFee && (
              <div class="desc-edit">
                <div>
                  <div class="label">{t('v.description')}</div>
                  <ClearableInput value={descText} maxLength={200} ariaLabel={t('v.description')} onValue={setDescText} suggestions={suggestDescriptions(descIndex, descText)} />
                </div>
                {descText.trim() && descText.trim() !== csvDescription(single) && (
                  <label class="switch">
                    <input type="checkbox" checked={asRule} onChange={(e) => setAsRule(e.currentTarget.checked)} />
                    <span>
                      {(() => {
                        const n = sameDescriptionRows(draft, single).length;
                        return n > 0 ? t('v.renameRuleMany', { n }) : t('v.renameRuleNone');
                      })()}
                    </span>
                  </label>
                )}
                {single.originalDescription && <p class="muted small-text">{t('v.original', { text: single.originalDescription })}</p>}
                {single.originalDescription && (
                  <div class="seg">
                    <button
                      class="btn small"
                      onClick={() => {
                        setDraft(renameRows(draft, [single.id], single.originalDescription!, catRules, null));
                        setEditing(null);
                      }}
                    >
                      {t('v.renameRestore')}
                    </button>
                  </div>
                )}
              </div>
            )}
            <div>
              <div class="label">{t('v.type')}</div>
              <div class="seg" role="group">
                {TYPES.map((ty) => (
                  <button
                    key={ty}
                    class={'btn small' + (single?.type === ty ? ' on' : '')}
                    aria-pressed={single?.type === ty}
                    onClick={() => {
                      setDraft(setType(draft, editing, ty));
                      if (!single) setEditing(null);
                    }}
                  >
                    {t(`type.${ty}` as Key)}
                  </button>
                ))}
              </div>
            </div>
            {single && (single.type === 'transfer' || single.type === 'investment') && !single.pairWith && accounts.length > 1 && (
              <div class="counter-box">
                <div class="label">{single.type === 'investment' ? t('counter.broker') : t('counter.other')}</div>
                <AccountPicker
                  accounts={accounts
                    .filter((a) => a.id !== draft.accountId)
                    .sort((a, b) => Number(b.isInvestment && single.type === 'investment') - Number(a.isInvestment && single.type === 'investment'))}
                  value={single.counterAccountId ?? null}
                  onChange={(id) => setDraft(setCounterAccount(draft, [single.id], id))}
                />
              </div>
            )}
            <div>
              <div class="label">{t('v.category')}</div>
              <CategoryChips
                categories={categories}
                counts={counts}
                selected={single?.categoryId ?? null}
                onSelect={(id) => chooseCategory(editing, id)}
              />
            </div>
            {single && single.included && (
              <button
                class="btn primary sheet-validate"
                disabled={busy || needsCategory(single)}
                title={needsCategory(single) ? t('v.validateNeedsCategory') : undefined}
                onClick={() => void validateOne(single.id)}
              >
                ✓ {t('v.validateThis')}
              </button>
            )}
            <button
              class="btn"
              onClick={() => {
                const include = single ? !single.included : false;
                setDraft(setIncluded(draft, editing, include));
                setEditing(null);
                if (!single) setSelected(new Set());
              }}
            >
              {single && !single.included ? t('v.include') : t('v.exclude')}
            </button>
          </div>
        </Sheet>
      )}

      {simValidate && (
        <Sheet title={t('v.simTitle')} onClose={() => setSimValidate(null)}>
          <div class="form">
            <p>
              {tn('v.simQuestion', simValidate.ids.length, {
                merchant: simValidate.row.merchant,
                what: simValidate.row.categoryId && catById.has(simValidate.row.categoryId)
                  ? categoryLabel(catById, simValidate.row.categoryId)
                  : t(`type.${simValidate.row.type}` as Key),
              })}
            </p>
            <div class="actions">
              <button
                class="btn primary"
                disabled={busy}
                onClick={() => {
                  const sv = simValidate;
                  setSimValidate(null);
                  const ids = sv.ids.filter((id) => latest.current.rows.some((r) => r.id === id));
                  void validate(ids, copyClassification(latest.current, ids, sv.row));
                }}
              >
                ✓ {tn('v.simYes', simValidate.ids.length)}
              </button>
              <button class="btn" onClick={() => setSimValidate(null)}>{t('v.simNo')}</button>
            </div>
          </div>
        </Sheet>
      )}

      {similar && (
        <Sheet title={t('v.applyYes')} onClose={() => setSimilar(null)}>
          <div class="form">
            <p>
              {t('v.applySimilar', {
                category: categoryLabel(catById, similar.categoryId),
                n: similar.ids.length,
                merchant: similar.merchant,
              })}
            </p>
            <div class="actions">
              <button
                class="btn primary"
                onClick={() => {
                  setDraft(setCategory(draft, similar.ids, similar.categoryId));
                  setSimilar(null);
                }}
              >
                {t('v.applyYes')}
              </button>
              <button class="btn" onClick={() => setSimilar(null)}>{t('v.applyNo')}</button>
            </div>
          </div>
        </Sheet>
      )}

      {confirmFinish && (
        <Sheet title={t('v.finishTitle')} onClose={() => setConfirmFinish(false)}>
          <div class="form">
            <p>{t('v.finishText', { n: draft.rows.length })}</p>
            <div class="actions">
              <button class="btn primary" onClick={() => void close()}>{t('v.finishYes')}</button>
              <button class="btn" onClick={() => setConfirmFinish(false)}>{t('v.keep')}</button>
            </div>
          </div>
        </Sheet>
      )}

      {confirmCancel && (
        <Sheet title={t('v.cancelTitle')} onClose={() => setConfirmCancel(false)}>
          <div class="form">
            <p>{t('v.cancelText')}</p>
            <div class="actions">
              <button class="btn danger" onClick={() => void discardAll()}>{t('v.cancelYes')}</button>
              <button class="btn" onClick={() => setConfirmCancel(false)}>{t('v.keep')}</button>
            </div>
          </div>
        </Sheet>
      )}

      {summary && (
        <Sheet title={t('v.doneTitle')} onClose={props.onFinished}>
          <div class="form">
            <p>{t('v.doneText', { imported: summary.imported, dups: summary.dups, rules: summary.rules })}</p>
            <button class="btn primary" onClick={props.onFinished}>{t('v.done')}</button>
          </div>
        </Sheet>
      )}
    </main>
  );
}
