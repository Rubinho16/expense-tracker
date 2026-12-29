import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t, tn, getLanguage } from '../i18n';
import { TX_TYPES, usesCategory, type Account, type BalanceCheck, type Category, type ImportDraft, type Transaction, type TxType } from '../data/types';
import {
  categoryUsageCounts, deleteDraft, listBalanceChecks, updateAccount, trashTransactions, restoreFromTrash, getDraft, listRules, listTransactions, replaceRules, restoreTransactions,
  setTransactionsAccount, setTransactionsCategory, setTransactionsType,
} from '../data/repository';
import { learnFromEdits } from '../import/accept';
import { todayIso, addDays, now } from '../domain/clock';
import { backupReminder } from '../export/reminder';
import { myAmount, myBase } from '../domain/share';
import { findPairCandidates } from '../domain/pairs';
import { categoryLabel, withDescendants } from '../domain/categories';
import { formatDay, formatMoney } from '../domain/money';
import { accountShort, buildItems, dayTotals, rowView, type ListItem, type ViewCtx } from '../domain/txList';
import { bumpData, changeSettings, navigate, refreshAccounts, showToast, useApp } from './store';
import { Sheet } from './Sheet';
import { AccountList } from './AccountPicker';
import { CategoryChips } from './CategoryChips';
import { useDragSelect } from './useDragSelect';
import { TxFilterSheet } from './TxFilterSheet';
import { BalanceSheet } from './BalanceSheet';
import { ConfirmSheet } from './ConfirmSheet';
import { reminderDue } from '../domain/balance';
import { activeFilterCount, loadFilters, NONE, periodRange, saveFilters, type TxFilters } from './txFilters';

const PAGE = 150;

function dayLabel(iso: string): string {
  const today = todayIso();
  if (iso === today) return t('date.today');
  if (iso === addDays(today, -1)) return t('date.yesterday');
  const label = formatDay(iso, getLanguage(), today);
  return label.charAt(0).toLocaleUpperCase() + label.slice(1);
}

function matches(tx: Transaction, label: string, q: string): boolean {
  const hay = [tx.description, tx.originalDescription ?? '', tx.merchant ?? '', label, t(`type.${tx.type}` as const), String(Math.abs(myAmount(tx))), tx.date].join(' ').toLocaleLowerCase();
  return q
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

function Row(props: { item: ListItem; ctx: ViewCtx; cat?: Category; selecting: boolean; checked: boolean; onToggle: () => void; wasGesture: () => boolean }) {
  const { item, ctx, cat, selecting, checked } = props;
  const { tx } = item;
  const v = rowView(item, ctx);
  return (
    <li data-txid={tx.id}>
      <button
        class={'tx-row' + (checked ? ' sel' : '')}
        role={selecting ? 'checkbox' : undefined}
        aria-checked={selecting ? checked : undefined}
        onClick={() => {
          if (props.wasGesture()) return;
          if (selecting) props.onToggle();
          else navigate(`/edit/${tx.id}`);
        }}
      >
        {selecting && <span class={'check' + (checked ? ' on' : '')} aria-hidden="true">{checked ? '✓' : ''}</span>}
        <span class={'dot' + (v.neutral ? ' neutral' : '')} style={v.neutral ? undefined : { background: cat?.color ?? '#94a3b8' }} aria-hidden="true">{v.icon}</span>
        <span class="tx-main">
          <span class="tx-title">{v.title}</span>
          <span class="tx-sub">
            <span class={v.subMissing ? 'nocat' : undefined}>{v.subMain}</span>
            {v.subAcc && ` · ${v.subAcc}`}
          </span>
        </span>
        <span class="tx-amount">
          <span class={'amt amt-' + v.tone}>{v.amount}</span>
          {tx.currency !== 'EUR' && !item.merged && (
            <span class="muted small-text">
              {tx.fxPending && <span title={t('tx.fxPending')} aria-label={t('tx.fxPending')}>⏳ </span>}
              {tx.fxRate > 0 ? `≈ ${formatMoney(myBase(tx), 'EUR', ctx.lang)}` : '—'}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

export function TransactionsScreen() {
  const { categories, accounts, dataVersion, settings } = useApp();
  const [all, setAll] = useState<Transaction[] | null>(null);
  const [filters, setFilters] = useState<TxFilters>(loadFilters);
  const [filterSheet, setFilterSheet] = useState(false);
  const [checks, setChecks] = useState<BalanceCheck[]>([]);
  const [balanceOf, setBalanceOf] = useState<Account | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [accountSheet, setAccountSheet] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [pending, setPending] = useState<ImportDraft | null>(null);
  const [onlyUncat, setOnlyUncat] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [categorySheet, setCategorySheet] = useState(false);
  const [typeSheet, setTypeSheet] = useState(false);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [hintSeen, setHintSeen] = useState(() => localStorage.getItem('tx-select-hint') === '1');
  const listRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const orderedRef = useRef<string[]>([]);

  // Os filtros ficam guardados: sair do ecrã e voltar não os apaga.
  useEffect(() => saveFilters(filters), [filters]);
  const patchFilters = (patch: Partial<TxFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setLimit(PAGE);
  };

  useEffect(() => {
    void listBalanceChecks().then(setChecks);
    listTransactions().then(setAll);
    getDraft().then((d) => setPending(d ?? null));
  }, [dataVersion]);

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  // Filtros que apontam para categorias/contas apagadas deixam de se aplicar.
  const activeCats = useMemo(() => filters.cats.filter((c) => c === NONE || catById.has(c)), [filters.cats, catById]);
  const activeAccs = useMemo(() => filters.accs.filter((a) => a === NONE || accById.has(a)), [filters.accs, accById]);
  // Filtrar por uma categoria principal inclui as subcategorias.
  const activeCatIds = useMemo(() => new Set(activeCats.flatMap((c) => (c === NONE ? [] : withDescendants(categories, c)))), [categories, activeCats]);
  const range = useMemo(() => periodRange(filters, todayIso()), [filters.period, filters.from, filters.to]);
  const query = filters.query.trim();

  // Transações em stand-by: importadas sem categoria (as transferências não precisam de categoria).
  const uncatCount = useMemo(() => (all ?? []).filter((tx) => !tx.categoryId && usesCategory(tx.type)).length, [all]);
  const showUncat = onlyUncat && uncatCount > 0;

  const filtered = useMemo(
    () =>
      (all ?? []).filter(
        (tx) =>
          (!showUncat || (!tx.categoryId && usesCategory(tx.type))) &&
          (!filters.types.length || filters.types.includes(tx.type)) &&
          (!activeAccs.length || activeAccs.includes(tx.accountId ?? NONE)) &&
          (!activeCats.length || (tx.categoryId ? activeCatIds.has(tx.categoryId) : activeCats.includes(NONE))) &&
          (!range || ((!range.from || tx.date >= range.from) && (!range.to || tx.date <= range.to))) &&
          (!query || matches(tx, `${categoryLabel(catById, tx.categoryId)} ${tx.accountId ? (accById.get(tx.accountId)?.name ?? '') : ''}`, query)),
      ),
    [all, query, catById, accById, showUncat, activeCats, activeCatIds, filters.types, activeAccs, range],
  );
  const reminder = useMemo(() => backupReminder(settings, all ?? [], now()), [settings, all]);
  // Contas com o saldo por conferir há mais tempo do que o escolhido.
  const dueBalances = useMemo(() => accounts.map((a) => ({ a, due: reminderDue(a, checks, todayIso()) })).filter((x) => x.due), [accounts, checks]);
  const snooze = async (a: Account) => {
    await updateAccount(a.id, { balanceSnoozedUntil: addDays(todayIso(), 1) });
    await refreshAccounts();
  };
  const pairCount = useMemo(() => (accounts.length > 1 && all ? findPairCandidates(all, accounts).length : 0), [accounts, all]);
  // Transferências ligadas com as duas pontas à vista passam a uma só linha.
  const items = useMemo(() => buildItems(filtered, all ?? []), [filtered, all]);
  const dayTotal = useMemo(() => dayTotals(filtered), [filtered]);
  const shown = items.slice(0, limit);
  orderedRef.current = shown.map((i) => i.tx.id);
  const filterCount = activeFilterCount({ ...filters, cats: activeCats, accs: activeAccs });
  const filtering = showUncat || filterCount > 0 || !!query;
  const ctx = useMemo<ViewCtx>(() => ({ accById, catById, lang: getLanguage(), hideAccount: accounts.length === 0 || activeAccs.length === 1 }), [accById, catById, accounts.length, activeAccs.length, settings]);

  // Uma linha junta duas transações: selecionar a linha seleciona as duas pontas.
  const pairedWith = useMemo(() => new Map(items.filter((i) => i.merged && i.partner).map((i) => [i.tx.id, i.partner!.id])), [items]);
  // Só conta como selecionado o que está à vista nos filtros atuais (nunca se apaga o que está escondido).
  const selIds = useMemo(() => {
    const ids = new Set(filtered.filter((tx) => selected.has(tx.id)).map((tx) => tx.id));
    for (const [primary, other] of pairedWith) if (selected.has(primary)) ids.add(other);
    return [...ids];
  }, [filtered, selected, pairedWith]);
  const selRows = useMemo(() => items.filter((i) => selected.has(i.tx.id)).length, [items, selected]);

  const groups = useMemo(() => {
    const m = new Map<string, ListItem[]>();
    for (const it of shown) {
      const list = m.get(it.tx.date);
      if (list) list.push(it);
      else m.set(it.tx.date, [it]);
    }
    return [...m.entries()];
  }, [shown]);

  const chips: { key: string; label: string; remove: () => void }[] = [
    ...activeCats.map((c) => ({
      key: 'c' + c,
      label: c === NONE ? t('common.noCategory') : `${catById.get(c)!.icon} ${catById.get(c)!.name}`,
      remove: () => patchFilters({ cats: filters.cats.filter((x) => x !== c) }),
    })),
    ...filters.types.map((ty) => ({ key: 't' + ty, label: t(`type.${ty}` as const), remove: () => patchFilters({ types: filters.types.filter((x) => x !== ty) }) })),
    ...activeAccs.map((a) => ({
      key: 'a' + a,
      label: a === NONE ? t('acc.none') : accountShort(accById.get(a)!),
      remove: () => patchFilters({ accs: filters.accs.filter((x) => x !== a) }),
    })),
    ...(range
      ? [{
          key: 'p',
          label: filters.period === 'custom' ? `${filters.from || '…'} – ${filters.to || '…'}` : t(`tx.period.${filters.period}` as const),
          remove: () => patchFilters({ period: 'all', from: '', to: '' }),
        }]
      : []),
  ];

  const drag = useDragSelect({
    container: listRef,
    getOrderedIds: () => orderedRef.current,
    getSelected: () => selectedRef.current,
    onStart: (id) => {
      setSelecting(true);
      setSelected((prev) => new Set(prev).add(id));
    },
    onEnd: () => {
      localStorage.setItem('tx-select-hint', '1');
      setHintSeen(true);
    },
    onChange: setSelected,
  });

  const toggle = (id: string) => {
    const n = new Set(selected);
    n.has(id) ? n.delete(id) : n.add(id);
    setSelected(n);
  };
  const exitSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
    setConfirmDelete(false);
    setCategorySheet(false);
    setTypeSheet(false);
    setAccountSheet(false);
  };

  const openCategorySheet = () => {
    void categoryUsageCounts().then(setCounts);
    setCategorySheet(true);
  };

  const changeCategory = async (categoryId: string) => {
    const rulesBefore = await listRules();
    const before = await setTransactionsCategory(selIds, categoryId);
    // Cada transação importada com comerciante conta como confirmação/correção da regra.
    await learnFromEdits(before.filter((tx) => tx.source === 'csv').map((tx) => ({ merchant: tx.merchant, categoryId, type: tx.type })));
    bumpData();
    setCategorySheet(false);
    if (before.length) {
      showToast(
        t('tx.categoryChanged', { n: before.length }),
        { label: t('common.undo'), run: () => void restoreTransactions(before).then(() => replaceRules(rulesBefore)).then(bumpData) },
        8000,
      );
    }
    exitSelecting();
  };

  const changeType = async (type: TxType) => {
    const rulesBefore = await listRules();
    const before = await setTransactionsType(selIds, type);
    // As importadas ensinam o tipo (e a categoria, se continuar a ter) ao comerciante.
    await learnFromEdits(
      before.filter((tx) => tx.source === 'csv').map((tx) => ({ merchant: tx.merchant, categoryId: usesCategory(type) ? tx.categoryId : null, type })),
    );
    bumpData();
    setTypeSheet(false);
    if (before.length) {
      showToast(
        tn('tx.typeChanged', before.length),
        { label: t('common.undo'), run: () => void restoreTransactions(before).then(() => replaceRules(rulesBefore)).then(bumpData) },
        8000,
      );
    }
    exitSelecting();
  };

  const changeAccount = async (accountId: string | null) => {
    const before = await setTransactionsAccount(selIds, accountId);
    bumpData();
    setAccountSheet(false);
    if (before.length) showToast(tn('acc.changed', before.length), { label: t('common.undo'), run: () => void restoreTransactions(before).then(bumpData) }, 8000);
    exitSelecting();
  };

  const deleteSelected = async () => {
    const removed = (all ?? []).filter((tx) => selIds.includes(tx.id));
    const ids = removed.map((tx) => tx.id);
    await trashTransactions(ids);
    bumpData();
    showToast(
      removed.length === 1 ? t('tx.deletedOne') : t('tx.deletedMany', { n: removed.length }),
      { label: t('common.undo'), run: () => void restoreFromTrash(ids).then(bumpData) },
      8000,
    );
    exitSelecting();
  };

  return (
    <main class={'screen' + (selecting ? ' selecting' : '')}>
      <header class="screen-head">
        <h1>{selecting ? t('tx.selectedCount', { n: selRows }) : t('tx.title')}</h1>
        {selecting ? (
          <button class="btn small" onClick={exitSelecting}>{t('common.cancel')}</button>
        ) : (
          <>
            <button class="icon-btn" aria-label={t('settings.categories')} onClick={() => navigate('/categories')}>🏷️</button>
            <button class="icon-btn" aria-label={t('settings.title')} onClick={() => navigate('/settings')}>⚙️</button>
          </>
        )}
      </header>

      {pending && (
        <section class="card pending" role="status">
          <strong>{t('import.pendingTitle')}</strong>
          <span class="muted small-text">{t('import.pendingText', { file: pending.fileName, n: pending.rows.length })}</span>
          <div class="actions row-actions">
            <button class="btn primary small" onClick={() => navigate('/import')}>{t('import.continue')}</button>
            <button
              class="btn small"
              onClick={() => setConfirmDiscard(true)}
            >
              {t('import.discard')}
            </button>
          </div>
        </section>
      )}

      {accounts.length === 0 && (all?.length ?? 0) > 0 && !settings?.accountsIntroDismissed && (
        <section class="card acc-intro" role="status">
          <span>{t('acc.introCard')}</span>
          <div class="actions row-actions">
            <button class="btn small primary" onClick={() => navigate('/accounts')}>{t('acc.create')}</button>
            <button class="btn small" onClick={() => void changeSettings({ accountsIntroDismissed: true })}>{t('acc.notNow')}</button>
          </div>
        </section>
      )}

      {pairCount > 0 && !selecting && (
        <section class="card pairs-banner" role="status">
          <span>🔗 {tn('pairs.banner', pairCount)}</span>
          <button class="btn small primary" onClick={() => navigate('/pairs')}>{t('pairs.review')}</button>
        </section>
      )}

      {dueBalances.length > 0 && !selecting && (
        <section class="card bal-remind" role="status">
          {dueBalances.map(({ a, due }) => (
            <div key={a.id} class="bal-remind-row">
              <span class="grow">
                {due!.days === null ? t('bal.remindNever', { name: accountShort(a) }) : tn('bal.remind', due!.days, { name: accountShort(a) })}
              </span>
              <button class="btn small primary" onClick={() => setBalanceOf(a)}>{t('bal.remindAction')}</button>
              <button class="icon-btn" aria-label={t('bal.snooze')} title={t('bal.snooze')} onClick={() => void snooze(a)}>✕</button>
            </div>
          ))}
        </section>
      )}
      {confirmDiscard && pending && (
        <ConfirmSheet
          text={t('confirm.draft', { file: pending.fileName })}
          confirmLabel={t('confirm.discard')}
          onConfirm={async () => {
            await deleteDraft();
            setPending(null);
            setConfirmDiscard(false);
          }}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
      {balanceOf && <BalanceSheet account={balanceOf} onClose={() => setBalanceOf(null)} />}

      {reminder && (
        <section class="card reminder" role="status">
          <span>{reminder.never ? t('backup.bannerNever') : t('backup.bannerDays', { n: reminder.days })}</span>
          <button class="btn small primary" onClick={() => navigate('/backup')}>{t('backup.bannerCta')}</button>
        </section>
      )}

      <button class="btn import-btn" onClick={() => navigate('/import')}>⬆ {t('import.button')}</button>

      {uncatCount > 0 && (
        <button class={'btn uncat-btn' + (showUncat ? ' on' : '')} aria-pressed={showUncat} onClick={() => setOnlyUncat(!showUncat)}>
          🔴 {t('tx.uncatBanner', { n: uncatCount })}
          {showUncat ? ` · ${t('tx.uncatShowAll')}` : ''}
        </button>
      )}

      {all && all.length > 0 && (
        <>
          <div class="filters">
            <input
              type="search"
              class="search"
              placeholder={t('tx.search')}
              aria-label={t('tx.search')}
              value={filters.query}
              onInput={(e) => patchFilters({ query: e.currentTarget.value })}
            />
            <button class="icon-btn filter-btn" aria-label={t('tx.filters')} title={t('tx.filters')} onClick={() => setFilterSheet(true)}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0" />
                <circle cx="16" cy="6" r="2" />
                <circle cx="8" cy="12" r="2" />
                <circle cx="18" cy="18" r="2" />
              </svg>
              {filterCount > 0 && <span class="filter-badge">{filterCount}</span>}
            </button>
          </div>
          {chips.length > 0 && (
            <div class="fbar" role="group" aria-label={t('tx.filters')}>
              {chips.map((c) => (
                <span key={c.key} class="fchip small on">
                  <span>{c.label}</span>
                  <button type="button" aria-label={t('tx.removeFilter', { name: c.label })} onClick={c.remove}>✕</button>
                </span>
              ))}
            </div>
          )}
        </>
      )}
      {all && filtering && filtered.length > 0 && <p class="muted small-text results">{t('tx.results', { n: filtered.length, total: all.length })}</p>}

      {all && all.length > 0 && !hintSeen && <p class="muted small-text hint">💡 {t('tx.hint')}</p>}

      {all && all.length === 0 && (
        <div class="empty">
          <p>{t('tx.empty')}</p>
          <p class="muted">{t('tx.emptyHint')}</p>
        </div>
      )}
      {all && all.length > 0 && filtered.length === 0 && <p class="muted">{t('tx.noResults')}</p>}

      <div ref={listRef}>
      {groups.map(([day, rows]) => {
        const total = dayTotal.get(day);
        return (
          <section key={day} class="day">
            <h2 class="day-title">
              <span>{dayLabel(day)}</span>
              {total !== undefined && <span class="day-total">{(total > 0 ? '+' : '') + formatMoney(total, 'EUR', ctx.lang)}</span>}
            </h2>
            <ul class="list txl">
              {rows.map((item) => (
                <Row
                  key={item.tx.id}
                  item={item}
                  ctx={ctx}
                  cat={item.tx.categoryId ? catById.get(item.tx.categoryId) : undefined}
                  selecting={selecting}
                  checked={selected.has(item.tx.id)}
                  onToggle={() => toggle(item.tx.id)}
                  wasGesture={drag.wasGesture}
                />
              ))}
            </ul>
          </section>
        );
      })}
      </div>

      {items.length > limit && (
        <button class="btn" onClick={() => setLimit(limit + PAGE)}>{t('tx.more')}</button>
      )}
      {/* Espaço para o botão + não tapar a última transação */}
      <div class="list-end" aria-hidden="true" />

      {!selecting && <button class="fab" aria-label={t('tx.add')} onClick={() => navigate('/new')}>+</button>}

      {selecting && (
        <div class="selbar" role="toolbar">
          <button class="btn small" disabled={items.length === 0} onClick={() => setSelected(new Set(items.map((i) => i.tx.id)))}>
            {t('tx.selectAll', { n: items.length })}
          </button>
          <button class="btn small" disabled={selIds.length === 0} onClick={() => setSelected(new Set())}>{t('tx.clearSelection')}</button>
          <button class="btn small" disabled={selIds.length === 0} onClick={openCategorySheet}>🏷️ {t('tx.changeCategory')}</button>
          <button class="btn small" disabled={selIds.length === 0} onClick={() => setTypeSheet(true)}>↕ {t('tx.changeType')}</button>
          {accounts.length > 0 && (
            <button class="btn small" disabled={selIds.length === 0} onClick={() => setAccountSheet(true)}>🏦 {t('acc.changeAccount')}</button>
          )}
          <button class="btn small danger" disabled={selIds.length === 0} onClick={() => setConfirmDelete(true)}>
            {t('tx.deleteSelected', { n: selIds.length })}
          </button>
        </div>
      )}

      {filterSheet && (
        <TxFilterSheet
          filters={filters}
          onChange={(f) => {
            setFilters(f);
            setLimit(PAGE);
          }}
          categories={categories}
          accounts={accounts}
          resultCount={filtered.length}
          onClose={() => setFilterSheet(false)}
        />
      )}

      {accountSheet && (
        <Sheet title={t('acc.sheetTitle', { n: selIds.length })} onClose={() => setAccountSheet(false)}>
          <AccountList accounts={accounts} selected={null} onPick={(id) => void changeAccount(id)} />
        </Sheet>
      )}

      {typeSheet && (
        <Sheet title={t('tx.typeSheetTitle', { n: selIds.length })} onClose={() => setTypeSheet(false)}>
          <div class="form">
            <div class="seg type-seg" role="group">
              {TX_TYPES.map((ty) => (
                <button key={ty} class="btn" onClick={() => void changeType(ty)}>
                  {t(`type.${ty}` as const)}
                </button>
              ))}
            </div>
            <p class="muted small-text">{t('tx.typeChangeHint')}</p>
          </div>
        </Sheet>
      )}

      {categorySheet && (
        <Sheet title={t('tx.categorySheetTitle', { n: selIds.length })} onClose={() => setCategorySheet(false)}>
          <CategoryChips categories={categories} counts={counts} selected={null} onSelect={(id) => void changeCategory(id)} />
        </Sheet>
      )}

      {confirmDelete && (
        <Sheet title={selIds.length === 1 ? t('tx.deleteTitleOne') : t('tx.deleteTitleMany', { n: selIds.length })} onClose={() => setConfirmDelete(false)}>
          <div class="form">
            <p>{t('tx.deleteText')}</p>
            <div class="actions">
              <button class="btn danger" onClick={() => void deleteSelected()}>{t('common.delete')}</button>
              <button class="btn" onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</button>
            </div>
          </div>
        </Sheet>
      )}
    </main>
  );
}
