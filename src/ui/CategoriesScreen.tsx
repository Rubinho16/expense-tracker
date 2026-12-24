import { useEffect, useMemo, useState } from 'preact/hooks';
import { t } from '../i18n';
import type { Category } from '../data/types';
import { categoryUsageCounts, createCategory, deleteCategory, RepoError, reorderCategories, updateCategory } from '../data/repository';
import { childrenOf, topCategories, treeOrder } from '../domain/categories';
import { EMOJI_CHOICES, lastGrapheme, suggestSubEmoji, suggestUniqueEmoji } from '../domain/emoji';
import { navigate, refreshCategories, useApp } from './store';
import { COLORS } from './categoryDefaults';
import { Sheet } from './Sheet';

const DEFAULT_ICON = '🏷️';

function errorText(e: unknown): string {
  if (e instanceof RepoError) {
    if (e.code === 'EMPTY_NAME') return t('cat.err.empty');
    if (e.code === 'DUPLICATE_NAME') return t('cat.err.duplicate');
    if (e.code === 'INVALID_PARENT') return t('cat.err.parent');
  }
  return t('cat.err.generic');
}

/** Seletor de emoji: grelha com um toque + campo para escrever qualquer outro (teclado de emojis do iPhone). */
export function EmojiPicker(props: { value: string; color: string; auto: boolean; onPick: (e: string) => void }) {
  const [typed, setTyped] = useState('');
  const choices = EMOJI_CHOICES.includes(props.value) ? EMOJI_CHOICES : [props.value, ...EMOJI_CHOICES];
  return (
    <div class="emoji-picker">
      <div class="label">
        {t('cat.iconLabel')} <span class="dot big" style={{ background: props.color }} aria-hidden="true">{props.value}</span>
        {props.auto && <span class="muted small-text"> · {t('cat.iconAuto')}</span>}
      </div>
      <p class="muted small-text">{t('cat.iconPick')}</p>
      <div class="emoji-grid" role="radiogroup" aria-label={t('cat.iconLabel')}>
        {choices.map((e) => (
          <button type="button" key={e} role="radio" aria-checked={e === props.value} class={'emoji-btn' + (e === props.value ? ' on' : '')} onClick={() => props.onPick(e)}>
            {e}
          </button>
        ))}
      </div>
      <label>
        {t('cat.iconType')}
        <input
          type="text"
          class="emoji-input"
          value={typed}
          aria-label={t('cat.iconType')}
          autoComplete="off"
          onInput={(e) => {
            // Aceita qualquer emoji, mesmo os que ocupam vários códigos (👨‍👩‍👧, 🇵🇹, 🏷️): fica o último escrito.
            const g = lastGrapheme(e.currentTarget.value);
            if (g) props.onPick(g);
            setTyped('');
            e.currentTarget.value = '';
          }}
        />
      </label>
    </div>
  );
}

export function CategoryForm(props: { initial?: Category; parentId?: string | null; onClose: () => void; onSaved?: (c: Category) => void }) {
  const { categories } = useApp();
  const init = props.initial;
  const presetParent = init ? (init.parentId ?? null) : (props.parentId ?? null);
  const parentCat = presetParent ? categories.find((c) => c.id === presetParent) : undefined;
  const [name, setName] = useState(init?.name ?? '');
  const [parentId, setParentId] = useState<string | null>(presetParent);
  const [icon, setIcon] = useState(init?.icon ?? DEFAULT_ICON);
  // Ícone automático a partir do nome, até o utilizador escolher um à mão.
  const [iconTouched, setIconTouched] = useState(!!init && init.icon !== DEFAULT_ICON);
  const [color, setColor] = useState(init?.color ?? parentCat?.color ?? COLORS[5]);
  const [error, setError] = useState('');

  const hasChildren = !!init && categories.some((c) => c.parentId === init.id);
  const parentOptions = topCategories(categories).filter((c) => c.id !== init?.id);
  // Por defeito, cada categoria tem um ícone que mais nenhuma usa.
  const others = categories.filter((c) => c.id !== init?.id).map((c) => c.icon);
  const parentNow = parentId ? categories.find((c) => c.id === parentId) : undefined;
  const auto = iconTouched ? null : parentNow ? suggestSubEmoji(name, others, parentNow.icon) : suggestUniqueEmoji(name, others);
  const shownIcon = iconTouched ? icon : (auto ?? icon);

  const save = async (e: Event) => {
    e.preventDefault();
    try {
      const data = { name, icon: shownIcon, color, parentId };
      const saved = init ? await updateCategory(init.id, data) : await createCategory(data);
      await refreshCategories();
      props.onSaved?.(saved);
      props.onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const title = init ? t('cat.edit') : parentCat ? t('cat.newSubOf', { name: parentCat.name }) : t('cat.new');
  return (
    <Sheet title={title} onClose={props.onClose}>
      <form onSubmit={save} class="form">
        <label>
          {t('cat.name')}
          <input type="text" value={name} autoFocus maxLength={40} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <label>
          {t('cat.parent')}
          <select
            value={parentId ?? ''}
            disabled={hasChildren}
            onChange={(e) => {
              const v = e.currentTarget.value || null;
              setParentId(v);
              const p = v ? categories.find((c) => c.id === v) : undefined;
              if (p && !init) setColor(p.color);
            }}
          >
            <option value="">{t('cat.parentNone')}</option>
            {parentOptions.map((c) => (
              <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
            ))}
          </select>
          {hasChildren && <span class="muted small-text block">{t('cat.parentLocked')}</span>}
        </label>
        <EmojiPicker
          value={shownIcon}
          color={color}
          auto={!!auto}
          onPick={(e) => {
            setIcon(e);
            setIconTouched(true);
          }}
        />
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

function DeleteDialog(props: { cat: Category; categories: Category[]; counts: Map<string, number>; onClose: () => void }) {
  const { cat, categories } = props;
  const subs = childrenOf(categories, cat.id);
  const gone = new Set([cat.id, ...subs.map((c) => c.id)]);
  const count = [...gone].reduce((n, id) => n + (props.counts.get(id) ?? 0), 0);
  const others = treeOrder(categories).filter((c) => !gone.has(c.id));
  const [target, setTarget] = useState<string>(cat.parentId ?? ''); // apagar uma subcategoria: por defeito vai para a principal
  const [error, setError] = useState('');

  const confirm = async () => {
    try {
      await deleteCategory(cat.id, target || null);
      await refreshCategories();
      props.onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Sheet title={t('cat.deleteTitle', { name: cat.name })} onClose={props.onClose}>
      <div class="form">
        <p>{count > 0 ? t('cat.deleteWithTx', { n: count }) : t('cat.deleteNoTx')}</p>
        {subs.length > 0 && <p class="warn">{subs.length === 1 ? t('cat.deleteSubsOne') : t('cat.deleteSubsMany', { n: subs.length })}</p>}
        <label>
          {t('cat.moveTo')}
          <select value={target} onChange={(e) => setTarget(e.currentTarget.value)}>
            <option value="">{t('common.noCategory')}</option>
            {others.map((c) => (
              <option key={c.id} value={c.id}>{c.parentId ? '    ↳ ' : ''}{c.icon} {c.name}</option>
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
  const [editing, setEditing] = useState<{ cat?: Category; parentId?: string | null } | null>(null);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    categoryUsageCounts().then(setCounts);
  }, [categories, deleting]);

  const tops = useMemo(() => topCategories(categories), [categories]);

  /** Move entre irmãs (principais entre si, ou subcategorias dentro da mesma principal). */
  const move = async (group: Category[], index: number, dir: -1 | 1) => {
    const ids = group.map((c) => c.id);
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    await reorderCategories(ids);
    await refreshCategories();
  };

  const row = (c: Category, group: Category[], i: number, sub: boolean) => (
    <li key={c.id} class={'row' + (sub ? ' sub' : '')}>
      <span class="dot" style={{ background: c.color }}>{c.icon}</span>
      <span class="grow">{c.name}</span>
      {!sub && (
        <button class="icon-btn" aria-label={`${t('cat.addSub')}: ${c.name}`} title={t('cat.addSub')} onClick={() => setEditing({ parentId: c.id })}>＋</button>
      )}
      <button class="icon-btn" aria-label={t('cat.moveUp')} disabled={i === 0} onClick={() => move(group, i, -1)}>↑</button>
      <button class="icon-btn" aria-label={t('cat.moveDown')} disabled={i === group.length - 1} onClick={() => move(group, i, 1)}>↓</button>
      <button class="icon-btn" aria-label={t('common.edit')} onClick={() => setEditing({ cat: c })}>✎</button>
      <button class="icon-btn" aria-label={t('common.delete')} onClick={() => setDeleting(c)}>🗑</button>
    </li>
  );

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/')}>←</button>
        <h1>{t('cat.title')}</h1>
        <button class="btn primary small" onClick={() => setEditing({})}>+ {t('common.add')}</button>
      </header>

      {categories.length === 0 && <p class="muted">{t('cat.empty')}</p>}
      <ul class="list cat-tree">
        {tops.map((c, i) => {
          const subs = childrenOf(categories, c.id);
          return [row(c, tops, i, false), ...subs.map((s, j) => row(s, subs, j, true))];
        })}
      </ul>

      {editing && <CategoryForm initial={editing.cat} parentId={editing.parentId} onClose={() => setEditing(null)} />}
      {deleting && <DeleteDialog cat={deleting} categories={categories} counts={counts} onClose={() => setDeleting(null)} />}
    </main>
  );
}
