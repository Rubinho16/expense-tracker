import { useEffect, useMemo, useState } from 'preact/hooks';
import { t, type Key } from '../i18n';
import { TX_TYPES, usesCategory, type CategoryRule } from '../data/types';
import { categoryUsageCounts, deleteRule, listRules, updateRule } from '../data/repository';
import { navigate, useApp } from './store';
import { CategoryChips } from './CategoryChips';
import { categoryLabel } from '../domain/categories';
import { Sheet } from './Sheet';
import { ConfirmSheet } from './ConfirmSheet';

const TYPES = TX_TYPES;

export function RulesScreen() {
  const { categories } = useApp();
  const [rules, setRules] = useState<CategoryRule[] | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());

  const reload = () => listRules().then((r) => setRules(r.sort((a, b) => b.confirmations - a.confirmations || a.merchant.localeCompare(b.merchant))));
  useEffect(() => {
    void reload();
    categoryUsageCounts().then(setCounts);
  }, []);

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const shown = (rules ?? []).filter((r) => {
    const q = query.trim().toLocaleLowerCase();
    return !q || r.merchant.toLocaleLowerCase().includes(q) || categoryLabel(catById, r.categoryId).toLocaleLowerCase().includes(q);
  });
  const rule = rules?.find((r) => r.id === editing);

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/settings')}>←</button>
        <h1>{t('rules.title')}</h1>
      </header>

      {rules && rules.length === 0 && <p class="muted">{t('rules.empty')}</p>}
      {rules && rules.length > 0 && (
        <input
          type="search"
          class="search"
          placeholder={t('rules.search')}
          aria-label={t('rules.search')}
          value={query}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
      )}
      {rules && rules.length > 0 && shown.length === 0 && <p class="muted">{t('rules.noResults')}</p>}

      <ul class="list">
        {shown.map((r) => {
          const c = r.categoryId ? catById.get(r.categoryId) : undefined;
          return (
            <li key={r.id}>
              <button class="tx-row" onClick={() => setEditing(r.id)}>
                <span class="dot" style={{ background: c?.color ?? '#94a3b8' }}>{c?.icon ?? '↔'}</span>
                <span class="tx-main">
                  <span class="tx-title">{r.merchant}</span>
                  <span class="muted small-text">
                    {c ? categoryLabel(catById, c.id) : t(`type.${r.type}` as Key)} · {t('rules.stats', { n: r.confirmations, c: r.corrections })}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {rule && (
        <Sheet title={rule.merchant} onClose={() => setEditing(null)}>
          <div class="form">
            <div>
              <div class="label">{t('v.type')}</div>
              <div class="seg">
                {TYPES.map((ty) => (
                  <button
                    key={ty}
                    class={'btn small' + (rule.type === ty ? ' on' : '')}
                    onClick={async () => {
                      await updateRule(rule.id, { type: ty, ...(!usesCategory(ty) ? { categoryId: null } : {}) });
                      await reload();
                    }}
                  >
                    {t(`type.${ty}` as Key)}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div class="label">{t('v.category')}</div>
              <CategoryChips
                categories={categories}
                counts={counts}
                selected={rule.categoryId}
                onSelect={async (id) => {
                  await updateRule(rule.id, { categoryId: id, ...(!usesCategory(rule.type) ? { type: 'expense' as const } : {}) });
                  await reload();
                  setEditing(null);
                }}
              />
            </div>
            <button
              class="btn danger-outline"
              onClick={() => setConfirmRemove(true)}
            >
              {t('common.delete')}
            </button>
          </div>
          {confirmRemove && (
            <ConfirmSheet
              text={t('confirm.rule', { merchant: rule.merchant })}
              onConfirm={async () => {
                await deleteRule(rule.id);
                await reload();
                setConfirmRemove(false);
                setEditing(null);
              }}
              onCancel={() => setConfirmRemove(false)}
            />
          )}
        </Sheet>
      )}
    </main>
  );
}
