import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n';
import type { Category } from '../data/types';
import { categoryUsageCounts, createCategory, deleteCategory, RepoError, reorderCategories, updateCategory } from '../data/repository';
import { navigate, refreshCategories, useApp } from './store';
import { COLORS } from './categoryDefaults';
import { Sheet } from './Sheet';

function errorText(e: unknown): string {
  if (e instanceof RepoError) {
    if (e.code === 'EMPTY_NAME') return t('cat.err.empty');
    if (e.code === 'DUPLICATE_NAME') return t('cat.err.duplicate');
  }
  return t('cat.err.generic');
}

export function CategoryForm(props: { initial?: Category; onClose: () => void; onSaved?: (c: Category) => void }) {
  const [name, setName] = useState(props.initial?.name ?? '');
  const [icon, setIcon] = useState(props.initial?.icon ?? '🏷️');
  const [color, setColor] = useState(props.initial?.color ?? COLORS[5]);
  const [error, setError] = useState('');

  const save = async (e: Event) => {
    e.preventDefault();
    try {
      const saved = props.initial
        ? await updateCategory(props.initial.id, { name, icon, color })
        : await createCategory({ name, icon, color });
      await refreshCategories();
      props.onSaved?.(saved);
      props.onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Sheet title={props.initial ? t('cat.edit') : t('cat.new')} onClose={props.onClose}>
      <form onSubmit={save} class="form">
        <label>
          {t('cat.name')}
          <input type="text" value={name} autoFocus maxLength={40} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <label>
          {t('cat.icon')}
          <input type="text" value={icon} maxLength={4} onInput={(e) => setIcon(e.currentTarget.value)} />
        </label>
        <div>
          <div class="label">{t('cat.color')}</div>
          <div class="swatches">
            {COLORS.map((c) => (
              <button
                type="button"
                key={c}
                class={'swatch' + (c === color ? ' selected' : '')}
                style={{ background: c }}
                aria-label={c}
                aria-pressed={c === color}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>
        {error && <p class="error" role="alert">{error}</p>}
        <div class="actions">
          <button type="submit" class="btn primary">{t('common.save')}</button>
          <button type="button" class="btn" onClick={props.onClose}>{t('common.cancel')}</button>
        </div>
      </form>
    </Sheet>
  );
}

function DeleteDialog(props: { cat: Category; others: Category[]; count: number; onClose: () => void }) {
  const [target, setTarget] = useState<string>('');
  const [error, setError] = useState('');

  const confirm = async () => {
    try {
      await deleteCategory(props.cat.id, target || null);
      await refreshCategories();
      props.onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Sheet title={t('cat.deleteTitle', { name: props.cat.name })} onClose={props.onClose}>
      <div class="form">
        <p>{props.count > 0 ? t('cat.deleteWithTx', { n: props.count }) : t('cat.deleteNoTx')}</p>
        <label>
          {t('cat.moveTo')}
          <select value={target} onChange={(e) => setTarget(e.currentTarget.value)}>
            <option value="">{t('common.noCategory')}</option>
            {props.others.map((c) => (
              <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
            ))}
          </select>
        </label>
        {error && <p class="error" role="alert">{error}</p>}
        <div class="actions">
          <button class="btn danger" onClick={confirm}>{t('common.delete')}</button>
          <button class="btn" onClick={props.onClose}>{t('common.cancel')}</button>
        </div>
      </div>
    </Sheet>
  );
}

export function CategoriesScreen() {
  const { categories } = useApp();
  const [editing, setEditing] = useState<Category | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    categoryUsageCounts().then(setCounts);
  }, [categories, deleting]);

  const move = async (index: number, dir: -1 | 1) => {
    const ids = categories.map((c) => c.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    await reorderCategories(ids);
    await refreshCategories();
  };

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/')}>←</button>
        <h1>{t('cat.title')}</h1>
        <button class="btn primary small" onClick={() => setEditing('new')}>+ {t('common.add')}</button>
      </header>

      {categories.length === 0 && <p class="muted">{t('cat.empty')}</p>}
      <ul class="list">
        {categories.map((c, i) => (
          <li key={c.id} class="row">
            <span class="dot" style={{ background: c.color }}>{c.icon}</span>
            <span class="grow">{c.name}</span>
            <button class="icon-btn" aria-label={t('cat.moveUp')} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button class="icon-btn" aria-label={t('cat.moveDown')} disabled={i === categories.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button class="icon-btn" aria-label={t('common.edit')} onClick={() => setEditing(c)}>✎</button>
            <button class="icon-btn" aria-label={t('common.delete')} onClick={() => setDeleting(c)}>🗑</button>
          </li>
        ))}
      </ul>

      {editing && <CategoryForm initial={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <DeleteDialog
          cat={deleting}
          others={categories.filter((c) => c.id !== deleting.id)}
          count={counts.get(deleting.id) ?? 0}
          onClose={() => setDeleting(null)}
        />
      )}
    </main>
  );
}
