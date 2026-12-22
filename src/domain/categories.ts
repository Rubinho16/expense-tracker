/** Categorias com um nível de subcategorias (Category.parentId). Funções puras. */
import type { Category } from '../data/types';

export const isTop = (c: Category): boolean => !c.parentId;

const byOrder = (a: Category, b: Category) => a.order - b.order || a.name.localeCompare(b.name);

export const topCategories = (cats: Category[]): Category[] => cats.filter(isTop).sort(byOrder);

export const childrenOf = (cats: Category[], parentId: string): Category[] => cats.filter((c) => c.parentId === parentId).sort(byOrder);

/** Categorias principais, cada uma seguida das suas subcategorias (para listas e menus). */
export function treeOrder(cats: Category[]): Category[] {
  const out: Category[] = [];
  for (const top of topCategories(cats)) out.push(top, ...childrenOf(cats, top.id));
  // subcategorias cuja principal desapareceu (não deve acontecer) vão para o fim
  const seen = new Set(out.map((c) => c.id));
  return [...out, ...cats.filter((c) => !seen.has(c.id))];
}

/** A própria categoria e as subcategorias dela. */
export function withDescendants(cats: Category[], id: string): string[] {
  return [id, ...cats.filter((c) => c.parentId === id).map((c) => c.id)];
}

/** Id da categoria principal (a própria, se já for principal). */
export function rootId(byId: Map<string, Category>, id: string | null): string | null {
  if (!id) return null;
  const c = byId.get(id);
  if (!c) return id;
  return c.parentId && byId.has(c.parentId) ? c.parentId : c.id;
}

/** "Casa › Renda" para subcategorias, "Casa" para principais. */
export function categoryLabel(byId: Map<string, Category>, id: string | null): string {
  if (!id) return '';
  const c = byId.get(id);
  if (!c) return '';
  const p = c.parentId ? byId.get(c.parentId) : undefined;
  return p ? `${p.name} › ${c.name}` : c.name;
}
