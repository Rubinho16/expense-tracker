import { useEffect, useMemo, useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import type { Category, ImportDraft, Transaction } from '../data/types';
import { deleteDraft, getDraft, listTransactions } from '../data/repository';
import { todayIso, addDays } from '../domain/clock';
import { formatDay, formatMoney } from '../domain/money';
import { navigate, useApp } from './store';

const PAGE = 150;

function dayLabel(iso: string): string {
  const today = todayIso();
  if (iso === today) return t('date.today');
  if (iso === addDays(today, -1)) return t('date.yesterday');
  const label = formatDay(iso, getLanguage(), today);
  return label.charAt(0).toLocaleUpperCase() + label.slice(1);
}

function matches(tx: Transaction, cat: Category | undefined, q: string): boolean {
  const hay = [tx.description, tx.merchant ?? '', cat?.name ?? '', String(Math.abs(tx.amount)), tx.date].join(' ').toLocaleLowerCase();
  return q
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

function Row({ tx, cat }: { tx: Transaction; cat?: Category }) {
  const lang = getLanguage();
  const title = tx.description || cat?.name || t('common.noCategory');
  return (
    <li>
      <button class="tx-row" onClick={() => navigate(`/edit/${tx.id}`)}>
        <span class="dot" style={{ background: cat?.color ?? '#94a3b8' }}>{cat?.icon ?? '•'}</span>
        <span class="tx-main">
          <span class="tx-title">{title}</span>
          {tx.description && <span class="muted small-text">{cat?.name ?? t('common.noCategory')}</span>}
        </span>
        <span class="tx-amount">
          <span class={tx.amount > 0 ? 'pos' : ''}>{formatMoney(tx.amount, tx.currency, lang)}</span>
          {tx.currency !== 'EUR' && (
            <span class="muted small-text">
              {tx.fxPending && <span title={t('tx.fxPending')} aria-label={t('tx.fxPending')}>⏳ </span>}
              {tx.fxRate > 0 ? `≈ ${formatMoney(tx.amountBase, 'EUR', lang)}` : '—'}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

export function TransactionsScreen() {
  const { categories, dataVersion } = useApp();
  const [all, setAll] = useState<Transaction[] | null>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [pending, setPending] = useState<ImportDraft | null>(null);
  const [onlyUncat, setOnlyUncat] = useState(false);

  useEffect(() => {
    listTransactions().then(setAll);
    getDraft().then((d) => setPending(d ?? null));
  }, [dataVersion]);

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  // Transações em stand-by: importadas sem categoria (as transferências não precisam de categoria).
  const uncatCount = useMemo(() => (all ?? []).filter((tx) => !tx.categoryId && tx.type !== 'transfer').length, [all]);
  const showUncat = onlyUncat && uncatCount > 0;

  const filtered = useMemo(
    () =>
      (all ?? []).filter(
        (tx) =>
          (!showUncat || (!tx.categoryId && tx.type !== 'transfer')) &&
          (!query.trim() || matches(tx, tx.categoryId ? catById.get(tx.categoryId) : undefined, query)),
      ),
    [all, query, catById, showUncat],
  );
  const shown = filtered.slice(0, limit);

  const groups = useMemo(() => {
    const m = new Map<string, Transaction[]>();
    for (const tx of shown) {
      const list = m.get(tx.date);
      if (list) list.push(tx);
      else m.set(tx.date, [tx]);
    }
    return [...m.entries()];
  }, [shown]);

  return (
    <main class="screen">
      <header class="screen-head">
        <h1>{t('tx.title')}</h1>
        <button class="icon-btn" aria-label={t('settings.categories')} onClick={() => navigate('/categories')}>🏷️</button>
        <button class="icon-btn" aria-label={t('settings.title')} onClick={() => navigate('/settings')}>⚙️</button>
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

      <button class="btn import-btn" onClick={() => navigate('/import')}>⬆ {t('import.button')}</button>

      {uncatCount > 0 && (
        <button class={'btn uncat-btn' + (showUncat ? ' on' : '')} aria-pressed={showUncat} onClick={() => setOnlyUncat(!showUncat)}>
          🔴 {t('tx.uncatBanner', { n: uncatCount })}
          {showUncat ? ` · ${t('tx.uncatShowAll')}` : ''}
        </button>
      )}

      {all && all.length > 0 && (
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
      )}

      {all && all.length === 0 && (
        <div class="empty">
          <p>{t('tx.empty')}</p>
          <p class="muted">{t('tx.emptyHint')}</p>
        </div>
      )}
      {all && all.length > 0 && filtered.length === 0 && <p class="muted">{t('tx.noResults')}</p>}

      {groups.map(([day, txs]) => (
        <section key={day} class="day">
          <h2 class="day-title">{dayLabel(day)}</h2>
          <ul class="list">
            {txs.map((tx) => (
              <Row key={tx.id} tx={tx} cat={tx.categoryId ? catById.get(tx.categoryId) : undefined} />
            ))}
          </ul>
        </section>
      ))}

      {filtered.length > limit && (
        <button class="btn" onClick={() => setLimit(limit + PAGE)}>{t('tx.more')}</button>
      )}

      <button class="fab" aria-label={t('tx.add')} onClick={() => navigate('/new')}>+</button>
    </main>
  );
}
