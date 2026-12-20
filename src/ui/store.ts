import { useEffect, useState } from 'preact/hooks';
import type { Category, Settings } from '../data/types';
import { getSettings, listCategories, updateSettings } from '../data/repository';
import { detectLanguage, setLanguage } from '../i18n';

export interface AppState {
  ready: boolean;
  settings: Settings | null;
  categories: Category[];
}

let state: AppState = { ready: false, settings: null, categories: [] };
const listeners = new Set<() => void>();

function set(next: Partial<AppState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export async function initApp(): Promise<void> {
  const settings = await getSettings(detectLanguage());
  setLanguage(settings.language);
  set({ settings, categories: await listCategories(), ready: true });
}

export async function refreshCategories(): Promise<void> {
  set({ categories: await listCategories() });
}

export async function changeSettings(patch: Partial<Omit<Settings, 'id'>>): Promise<void> {
  const settings = await updateSettings(patch);
  if (patch.language) setLanguage(patch.language);
  set({ settings });
}

export function useApp(): AppState {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return state;
}

/* Router mínimo por hash: #/ , #/categories, #/settings, #/analysis */
export type Route = '/' | '/categories' | '/settings' | '/analysis';
const routes: Route[] = ['/', '/categories', '/settings', '/analysis'];

function readRoute(): Route {
  const h = location.hash.replace(/^#/, '') || '/';
  return (routes as string[]).includes(h) ? (h as Route) : '/';
}

export function navigate(r: Route): void {
  location.hash = r;
}

export function useRoute(): Route {
  const [r, setR] = useState<Route>(readRoute());
  useEffect(() => {
    const on = () => setR(readRoute());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}
