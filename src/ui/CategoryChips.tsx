import { useState } from 'preact/hooks';
import { t } from '../i18n';
import type { Category } from '../data/types';
import { CategoryForm } from './CategoriesScreen';

/** Ordena por uso (mais usadas primeiro) e, em empate, pela ordem definida pelo utilizador. */
export function sortByUsage(categories: Category[], counts: Map<string, number>): Category[] {
  return [...categories].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.order - b.order);
}

/** Chips grandes de categoria + "+ Nova categoria". Reutilizado no registo manual e na validação de CSV. */
export function CategoryChips(props: {
  categories: Category[];
  counts: Map<string, number>;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  return (
    <>
      <div class="chips" role="group" aria-label={t('form.category')}>
        {sortByUsage(props.categories, props.counts).map((c) => (
          <button
            type="button"
            key={c.id}
            class={'chip' + (props.selected === c.id ? ' selected' : '')}
            style={{ '--chip-color': c.color }}
            aria-pressed={props.selected === c.id}
            onClick={() => props.onSelect(c.id)}
          >
            <span class="chip-icon">{c.icon}</span> {c.name}
          </button>
        ))}
        <button type="button" class="chip dashed" onClick={() => setCreating(true)}>
          {t('form.newCategory')}
        </button>
      </div>
      {creating && <CategoryForm onClose={() => setCreating(false)} onSaved={(c) => props.onSelect(c.id)} />}
    </>
  );
}
