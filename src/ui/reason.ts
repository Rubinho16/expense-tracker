import { t, type Key } from '../i18n';
import type { Category, DraftReason } from '../data/types';
import { categoryLabel } from '../domain/categories';

/** Converte o motivo estruturado em texto legível, no idioma atual. */
export function reasonText(r: DraftReason, categories: Category[]): string {
  const category = r.categoryId ? categoryLabel(new Map(categories.map((c) => [c.id, c])), r.categoryId) || '?' : '';
  return t(r.key as Key, { ...(r.params ?? {}), category });
}
