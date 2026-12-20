import { t, type Key } from '../i18n';
import type { Category, DraftReason } from '../data/types';

/** Converte o motivo estruturado em texto legível, no idioma atual. */
export function reasonText(r: DraftReason, categories: Category[]): string {
  const category = r.categoryId ? (categories.find((c) => c.id === r.categoryId)?.name ?? '?') : '';
  return t(r.key as Key, { ...(r.params ?? {}), category });
}
