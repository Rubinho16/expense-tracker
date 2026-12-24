import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n';
import type { DescriptionRule } from '../data/types';
import { deleteDescriptionRule, listDescriptionRules, listImportedDescriptions, RepoError, saveDescriptionRule } from '../data/repository';
import { navigate, showToast } from './store';
import { Sheet } from './Sheet';
import { ConfirmSheet } from './ConfirmSheet';

function errorText(e: unknown): string {
  if (e instanceof RepoError) {
    if (e.code === 'EMPTY_NAME') return t('drules.err.empty');
    if (e.code === 'DUPLICATE_NAME') return t('drules.err.duplicate');
    if (e.code === 'SAME_TEXT') return t('drules.err.same');
  }
  return t('cat.err.generic');
}

function RuleForm(props: { initial?: DescriptionRule; suggestions: string[]; onClose: () => void; onSaved: () => void }) {
  const [match, setMatch] = useState(props.initial?.match ?? '');
  const [replacement, setReplacement] = useState(props.initial?.replacement ?? '');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState('');

  const save = async (e: Event) => {
    e.preventDefault();
    try {
      await saveDescriptionRule({ id: props.initial?.id, match, replacement });
      showToast(t('drules.saved'));
      props.onSaved();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Sheet title={props.initial ? t('drules.edit') : t('drules.new')} onClose={props.onClose}>
      <form class="form" onSubmit={save}>
        <label>
          {t('drules.match')}
          <input type="text" list="csv-descriptions" value={match} autoFocus maxLength={200} onInput={(e) => setMatch(e.currentTarget.value)} />
        </label>
        <datalist id="csv-descriptions">
          {props.suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <label>
          {t('drules.replacement')}
          <input type="text" value={replacement} maxLength={200} onInput={(e) => setReplacement(e.currentTarget.value)} />
        </label>
        <p class="muted small-text">{t('drules.hint')}</p>
        {error && <p class="error" role="alert">{error}</p>}
        <div class="actions">
          <button type="submit" class="btn primary">{t('common.save')}</button>
          {props.initial && (
            <button
              type="button"
              class="btn danger-outline"
              onClick={() => setConfirmRemove(true)}
            >
              {t('common.delete')}
            </button>
          )}
          <button type="button" class="btn" onClick={props.onClose}>{t('common.cancel')}</button>
        </div>
      </form>
      {confirmRemove && props.initial && (
        <ConfirmSheet
          text={t('confirm.descRule', { match: props.initial.match, replacement: props.initial.replacement })}
          onConfirm={async () => {
            await deleteDescriptionRule(props.initial!.id);
            showToast(t('drules.deleted'));
            props.onSaved();
          }}
          onCancel={() => setConfirmRemove(false)}
        />
      )}
    </Sheet>
  );
}

export function DescriptionRulesScreen() {
  const [rules, setRules] = useState<DescriptionRule[] | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<DescriptionRule | 'new' | null>(null);

  const reload = () => listDescriptionRules().then((r) => setRules(r.sort((a, b) => a.match.localeCompare(b.match))));
  useEffect(() => {
    void reload();
    void listImportedDescriptions().then(setSuggestions);
  }, []);

  const q = query.trim().toLocaleLowerCase();
  const shown = (rules ?? []).filter((r) => !q || r.match.toLocaleLowerCase().includes(q) || r.replacement.toLocaleLowerCase().includes(q));

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/settings')}>←</button>
        <h1>{t('drules.title')}</h1>
        <button class="btn primary small" onClick={() => setEditing('new')}>+ {t('common.add')}</button>
      </header>
      <p class="muted">{t('drules.intro')}</p>

      {rules && rules.length === 0 && <p class="muted">{t('drules.empty')}</p>}
      {rules && rules.length > 0 && (
        <input type="search" class="search" placeholder={t('drules.search')} aria-label={t('drules.search')} value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
      )}
      {rules && rules.length > 0 && shown.length === 0 && <p class="muted">{t('drules.noResults')}</p>}

      <ul class="list">
        {shown.map((r) => (
          <li key={r.id}>
            <button class="tx-row drule" onClick={() => setEditing(r)}>
              <span class="tx-main">
                <span class="muted small-text tx-title">{r.match}</span>
                <span class="tx-title">→ {r.replacement}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {editing && (
        <RuleForm
          initial={editing === 'new' ? undefined : editing}
          suggestions={suggestions}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void reload();
          }}
        />
      )}
    </main>
  );
}
