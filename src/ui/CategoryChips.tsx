import { useMemo, useState } from 'preact/hooks';
import { t } from '../i18n';
import type { Category } from '../data/types';
import { childrenOf } from '../domain/categories';
import { CategoryForm } from './CategoriesScreen';

/** Ordena por uso (mais usadas primeiro) e, em empate, pela ordem definida pelo utilizador. */
export function sortByUsage(categories: Category[], counts: Map<string, number>): Category[] {
  return [...categories].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.order - b.order);
}

/**
 * Chips grandes de categoria + "+ Nova categoria". Reutilizado no registo manual, na validação de CSV,
 * nas regras e na mudança de categoria em lote.
 *
 * Subcategorias: tocar numa categoria que tem subcategorias abre a linha das subcategorias, com
 * "Só <categoria>" para ficar na principal. Com `selectParentOnOpen` (formulário de registo), o toque
 * também seleciona logo a principal, para o caso típico continuar a precisar de poucos toques.
 */
export function CategoryChips(props: {
  categories: Category[];
  counts: Map<string, number>;
  selected: string | null;
  onSelect: (id: string) => void;
  selectParentOnOpen?: boolean;
}) {
  const { categories, counts, selected } = props;
  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const selectedRoot = selected ? (byId.get(selected)?.parentId ?? selected) : null;
  const [open, setOpen] = useState<string | null>(() => (selectedRoot && categories.some((c) => c.parentId === selectedRoot) ? selectedRoot : null));
  const [creating, setCreating] = useState<{ parentId: string | null } | null>(null);

  // Uso de uma principal inclui o das subcategorias.
  const usage = useMemo(() => {
    const m = new Map(counts);
    for (const c of categories) if (c.parentId) m.set(c.parentId, (m.get(c.parentId) ?? 0) + (counts.get(c.id) ?? 0));
    return m;
  }, [categories, counts]);

  const tops = sortByUsage(categories.filter((c) => !c.parentId), usage);
  const openCat = open ? byId.get(open) : undefined;
  const subs = open ? sortByUsage(childrenOf(categories, open), counts) : [];

  const tapTop = (c: Category) => {
    if (!categories.some((x) => x.parentId === c.id)) {
      setOpen(null);
      props.onSelect(c.id);
      return;
    }
    if (open === c.id && !props.selectParentOnOpen) return setOpen(null);
    setOpen(c.id);
    if (props.selectParentOnOpen) props.onSelect(c.id);
  };

  const chip = (c: Category, on: boolean, onClick: () => void, label = c.name, extra = '') => (
    <button
      type="button"
      key={c.id + label}
      class={'chip' + (on ? ' selected' : '') + extra}
      style={{ '--chip-color': c.color }}
      aria-pressed={on}
      onClick={onClick}
    >
      <span class="chip-icon">{c.icon}</span> {label}
    </button>
  );

  return (
    <>
      <div class="chips" role="group" aria-label={t('form.category')}>
        {tops.map((c) => {
          const hasSubs = categories.some((x) => x.parentId === c.id);
          return (
            <span key={c.id} class="chip-wrap">
              {chip(c, selectedRoot === c.id, () => tapTop(c), hasSubs ? `${c.name} ›` : c.name, hasSubs ? ' has-subs' + (open === c.id ? ' open' : '') : '')}
            </span>
          );
        })}
        <button type="button" class="chip dashed" onClick={() => setCreating({ parentId: null })}>
          {t('form.newCategory')}
        </button>
      </div>

      {openCat && (
        <div class="subchips" role="group" aria-label={t('cat.subsOf', { name: openCat.name })}>
          <div class="label">{t('cat.subsOf', { name: openCat.name })}</div>
          <div class="chips">
            {chip(openCat, selected === openCat.id, () => props.onSelect(openCat.id), t('cat.onlyParent', { name: openCat.name }), ' only-parent')}
            {subs.map((c) => chip(c, selected === c.id, () => props.onSelect(c.id)))}
            <button type="button" class="chip dashed" onClick={() => setCreating({ parentId: openCat.id })}>
              {t('form.newSubcategory')}
            </button>
          </div>
        </div>
      )}

      {creating && (
        <CategoryForm
          parentId={creating.parentId}
          onClose={() => setCreating(null)}
          onSaved={(c) => {
            if (c.parentId) setOpen(c.parentId);
            props.onSelect(c.id);
          }}
        />
      )}
    </>
  );
}
