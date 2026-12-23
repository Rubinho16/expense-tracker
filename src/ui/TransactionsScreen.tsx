import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t, tn, getLanguage } from '../i18n';
import { TX_TYPES, usesCategory, type Account, type Category, type ImportDraft, type Transaction, type TxType } from '../data/types';
import {
  categoryUsageCounts, deleteDraft, deleteTransactions, getDraft, listRules, listTransactions, replaceRules, restoreTransactions,
  setTransactionsAccount, setTransactionsCategory, setTransactionsType,
} from '../data/repository';
import { learnFromEdits } from '../import/accept';
import { todayIso, addDays, now } from '../domain/clock';
import { backupReminder } from '../export/reminder';
import { myAmount, myBase } from '../domain/share';
import { findPairCandidates } from '../domain/pairs';
import { categoryLabel, treeOrder, withDescendants } from '../domain/categories';
import { formatDay, formatMoney } from '../domain/money';
import { bumpData, changeSettings, navigate, showToast, useApp } from './store';
import { Sheet } from './Sheet';
import { AccountList } from './AccountPicker';
import { CategoryChips } from './CategoryChips';
import { useDragSelect } from './useDragSelect';

const PAGE = 150;
/** Valor do filtro de categoria para "sem categoria". */
const NO_CATEGORY = '__none__';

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

/** Etiqueta do tipo na lista (as despesas não têm: são o caso normal). */
function typeTag(tx: Transaction, accById?: Map<string, Account>): string {
  const other = tx.counterAccountId ? accById?.get(tx.counterAccountId)?.name : undefined;
  if (tx.type === 'income') return t('type.income');
  if (tx.type === 'transfer') return `↔ ${t('type.transfer')}` + (other ? ` · ${t(tx.amount < 0 ? 'counter.to' : 'counter.from', { name: other })}` : '') + (tx.transferPairId ? ' 🔗' : '');
  if (tx.type === 'investment') return `📈 ${t('type.investment')}` + (other ? ` · ${other}` : '');
  return tx.amount > 0 ? t('tx.refund') : '';
}

function Row(props: { tx: Transaction; cat?: Category; label: string; account?: Account; accById?: Map<string, Account>; selecting: boolean; checked: boolean; onToggle: () => void; wasGesture: () => boolean }) {
  const { tx, cat, selecting, checked } = props;
  const lang = getLanguage();
  const title = tx.description || props.label || t('common.noCategory');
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
        <span class="dot" style={{ background: cat?.color ?? '#94a3b8' }}>{cat?.icon ?? '•'}</span>
        <span class="tx-main">
          <span class="tx-title">{title}</span>
          {(tx.description || typeTag(tx, props.accById) || props.account) && (
            <span class="muted small-text">
              {tx.description ? props.label || (usesCategory(tx.type) ? t('common.noCategory') : '') : ''}
              {typeTag(tx, props.accById) && <span class={`type-tag t-${tx.type}`}>{typeTag(tx, props.accById)}</span>}
              {props.account && <span class="acc-tag" title={props.account.name}>{props.account.icon} {props.account.name}</span>}
            </span>
          )}
        </span>
        <span class="tx-amount">
          <span class={tx.amount > 0 ? 'pos' : ''}>{formatMoney(myAmount(tx), tx.currency, lang)}</span>
          {tx.currency !== 'EUR' && (
            <span class="muted small-text">
              {tx.fxPending && <span title={t('tx.fxPending')} aria-label={t('tx.fxPending')}>⏳ </span>}
              {tx.fxRate > 0 ? `≈ ${formatMoney(myBase(tx), 'EUR', lang)}` : '—'}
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
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<TxType | ''>('');
  const [accFilter, setAccFilter] = useState('');
  const [accountSheet, setAccountSheet] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [pending, setPending] = useState<ImportDraft | null>(null);
  const [onlyUncat, setOnlyUncat] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [categorySheet, setCategorySheet] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [typeSheet, setTypeSheet] = useState(false);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const [hintSeen, setHintSeen] = useState(() => localStorage.getItem('tx-select-hint') === '1');
  const listRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const orderedRef = useRef<string[]>([]);

  useEffect(() => {
    listTransactions().then(setAll);
    getDraft().then((d) => setPending(d ?? null));
  }, [dataVersion]);

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const accById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const activeAcc = accFilter === NO_CATEGORY || accById.has(accFilter) ? accFilter : '';

  // Transações em stand-by: importadas sem categoria (as transferências não precisam de categoria).
  const uncatCount = useMemo(() => (all ?? []).filter((tx) => !tx.categoryId && usesCategory(tx.type)).length, [all]);
  const showUncat = onlyUncat && uncatCount > 0;
  // Se a categoria filtrada foi apagada entretanto, o filtro deixa de se aplicar.
  const activeCat = catFilter === NO_CATEGORY || catById.has(catFilter) ? catFilter : '';
  // Filtrar por uma categoria principal inclui as subcategorias.
  const activeIds = useMemo(() => new Set(activeCat && activeCat !== NO_CATEGORY ? withDescendants(categories, activeCat) : []), [categories, activeCat]);

  const filtered = useMemo(
    () =>
      (all ?? []).filter(
        (tx) =>
          (!showUncat || (!tx.categoryId && usesCategory(tx.type))) &&
          (!typeFilter || tx.type === typeFilter) &&
          (!activeAcc || (activeAcc === NO_CATEGORY ? !tx.accountId : tx.accountId === activeAcc)) &&
          (!activeCat || (activeCat === NO_CATEGORY ? !tx.categoryId : activeIds.has(tx.categoryId ?? ''))) &&
          (!query.trim() || matches(tx, `${categoryLabel(catById, tx.categoryId)} ${tx.accountId ? (accById.get(tx.accountId)?.name ?? '') : ''}`, query)),
      ),
    [all, query, catById, showUncat, activeCat, activeIds, typeFilter, activeAcc],
  );
  const reminder = useMemo(() => backupReminder(settings, all ?? [], now()), [settings, all]);
  const pairCount = useMemo(() => (accounts.length > 1 && all ? findPairCandidates(all, accounts).length : 0), [all, accounts]);
  const shown = filtered.slice(0, limit);
  orderedRef.current = shown.map((tx) => tx.id);
  const filtering = showUncat || !!activeCat || !!typeFilter || !!activeAcc || !!query.trim();

  // Só conta como selecionado o que está à vista nos filtros atuais (nunca se apaga o que está escondido).
  const selIds = useMemo(() => filtered.filter((tx) => selected.has(tx.id)).map((tx) => tx.id), [filtered, selected]);

  const groups = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const tx of shown) {
      const list = m.get(tx.date);
      if (list) list.push(tx);
      else m.set(tx.date, [tx]);
    }
    return [...m.entries()];
  }, [shown]);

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
    await deleteTransactions(selIds);
    bumpData();
    showToast(
      removed.length === 1 ? t('tx.deletedOne') : t('tx.deletedMany', { n: removed.length }),
      { label: t('common.undo'), run: () => void restoreTransactions(removed).then(bumpData) },
      8000,
    );
    exitSelecting();
  };

  return (
    <main class={'screen' + (selecting ? ' selecting' : '')}>
      <header class="screen-head">
        <h1>{selecting ? t('tx.selectedCount', { n: selIds.length }) : t('tx.title')}</h1>
        {selecting ? (
          <button class="btn small" onClick={exitSelecting}>{t('common.cancel')}</button>
        ) : (
          <>
            {all && all.length > 0 && (
              <button class="icon-btn" aria-label={t('tx.select')} title={t('tx.select')} onClick={() => setSelecting(true)}>☑️</button>
            )}
            <button class="icon-btn" aria-label={t('settings.categories')} onClick={() => navigate('/categories')}>🏷️</button>
            <button class="icon-btn" aria-label={t('settings.title')} onClick={() => navigate('/settings')}>⚙️</button>
            <button class="icon-btn" aria-label={t('menu.more')} title={t('menu.more')} onClick={() => setMenuOpen(true)}>⋮</button>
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
              onClick={async () => {
                await deleteDraft();
                setPending(null);
              }}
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
        <div class="filters">
          <input
            type="search"
            class="search"
            placeholder={t('tx.search')}
            aria-label={t('tx.search')}
            value={query}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setLimit(PAGE);
            }}
          />
          <select
            class="cat-filter"
            aria-label={t('tx.filterCategory')}
            value={activeCat}
            onChange={(e) => {
              setCatFilter(e.currentTarget.value);
              setLimit(PAGE);
            }}
          >
            <option value="">{t('tx.allCategories')}</option>
            <option value={NO_CATEGORY}>{t('common.noCategory')}</option>
            {treeOrder(categories).map((c) => (
              <option key={c.id} value={c.id}>{c.parentId ? '\u00a0\u00a0\u00a0↳ ' : ''}{c.icon} {c.name}</option>
            ))}
          </select>
          <select
            class="type-filter"
            aria-label={t('tx.filterType')}
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.currentTarget.value as TxType | '');
              setLimit(PAGE);
            }}
          >
            <option value="">{t('tx.allTypes')}</option>
            <option value="expense">{t('type.expense')}</option>
            <option value="income">{t('type.income')}</option>
            <option value="investment">{t('type.investment')}</option>
            <option value="transfer">{t('type.transfer')}</option>
          </select>
          {accounts.length > 0 && (
            <select
              class="acc-filter"
              aria-label={t('acc.filter')}
              value={activeAcc}
              onChange={(e) => {
                setAccFilter(e.currentTarget.value);
                setLimit(PAGE);
              }}
            >
              <option value="">{t('acc.all')}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.icon} {a.name}</option>
              ))}
              <option value={NO_CATEGORY}>{t('acc.none')}</option>
            </select>
          )}
        </div>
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
      {groups.map(([day, txs]) => (
        <section key={day} class="day">
          <h2 class="day-title">{dayLabel(day)}</h2>
          <ul class="list">
            {txs.map((tx) => (
              <Row
                key={tx.id}
                tx={tx}
                cat={tx.categoryId ? catById.get(tx.categoryId) : undefined}
                label={categoryLabel(catById, tx.categoryId)}
                account={tx.accountId ? accById.get(tx.accountId) : undefined}
                accById={accById}
                selecting={selecting}
                checked={selected.has(tx.id)}
                onToggle={() => toggle(tx.id)}
                wasGesture={drag.wasGesture}
              />
            ))}
          </ul>
        </section>
      ))}

      </div>

      {filtered.length > limit && (
        <button class="btn" onClick={() => setLimit(limit + PAGE)}>{t('tx.more')}</button>
      )}

      {!selecting && <button class="fab" aria-label={t('tx.add')} onClick={() => navigate('/new')}>+</button>}

      {selecting && (
        <div class="selbar" role="toolbar">
          <button class="btn small" disabled={filtered.length === 0} onClick={() => setSelected(new Set(filtered.map((tx) => tx.id)))}>
            {t('tx.selectAll', { n: filtered.length })}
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

      {menuOpen && (
        <Sheet title={t('menu.more')} onClose={() => setMenuOpen(false)}>
          <div class="form menu">
            <button class="btn" onClick={() => navigate('/backup')}>💾 {t('backup.title')}</button>
            <button class="btn" onClick={() => navigate('/import')}>⬆ {t('import.button')}</button>
            <button class="btn" onClick={() => navigate('/rules')}>🧠 {t('settings.rules')}</button>
            <button class="btn" onClick={() => navigate('/desc-rules')}>✏️ {t('settings.descRules')}</button>
            <button class="btn" onClick={() => navigate('/categories')}>🏷️ {t('settings.categories')}</button>
            <button class="btn" onClick={() => navigate('/accounts')}>🏦 {t('acc.title')}</button>
            <button class="btn" onClick={() => navigate('/pairs')}>🔗 {t('pairs.title')}</button>
          </div>
        </Sheet>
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
