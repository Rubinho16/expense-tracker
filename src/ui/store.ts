import { useEffect, useRef, useState } from 'preact/hooks';
import type { Account, Category, Settings } from '../data/types';
import { getSettings, listAccounts, listCategories, updateSettings } from '../data/repository';
import { detectLanguage, setLanguage } from '../i18n';
import { prefetchLatest, resolvePendingFx } from '../domain/fx';

export interface ToastState {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface AppState {
  ready: boolean;
  settings: Settings | null;
  categories: Category[];
  accounts: Account[];
  /** Incrementa sempre que as transações mudam (para as listas recarregarem). */
  dataVersion: number;
  toast: ToastState | null;
}

let state: AppState = { ready: false, settings: null, categories: [], accounts: [], dataVersion: 0, toast: null };
const listeners = new Set<() => void>();

function set(next: Partial<AppState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export async function initApp(): Promise<void> {
  const settings = await getSettings(detectLanguage());
  setLanguage(settings.language);
  set({ settings, categories: await listCategories(), accounts: await listAccounts(), ready: true });
  void syncFx();
  window.addEventListener('online', () => void syncFx());
}

/** Taxas de câmbio: atualiza a cache e corrige transações pendentes. Nunca bloqueia a app. */
async function syncFx(): Promise<void> {
  try {
    await prefetchLatest();
    if ((await resolvePendingFx()) > 0) bumpData();
  } catch {
    /* sem rede: tenta outra vez mais tarde */
  }
}

/** Recarrega tudo da base de dados (depois de restaurar um backup). */
export async function reloadAll(): Promise<void> {
  const settings = await getSettings(detectLanguage());
  setLanguage(settings.language);
  set({ settings, categories: await listCategories(), accounts: await listAccounts() });
  bumpData();
}

export async function refreshAccounts(): Promise<void> {
  set({ accounts: await listAccounts() });
}

export async function refreshCategories(): Promise<void> {
  set({ categories: await listCategories() });
}

export function bumpData(): void {
  set({ dataVersion: state.dataVersion + 1 });
}

export async function changeSettings(patch: Partial<Omit<Settings, 'id'>>): Promise<void> {
  const settings = await updateSettings(patch);
  if (patch.language) setLanguage(patch.language);
  set({ settings });
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
let toastId = 0;

export function showToast(message: string, action?: { label: string; run: () => void }, ms = 5000): void {
  clearTimeout(toastTimer);
  const id = ++toastId;
  set({ toast: { id, message, actionLabel: action?.label, onAction: action?.run } });
  toastTimer = setTimeout(() => {
    if (state.toast?.id === id) set({ toast: null });
  }, ms);
}

export function dismissToast(): void {
  clearTimeout(toastTimer);
  set({ toast: null });
}

export function useApp(): AppState {
  const [, force] = useState(0);
  const seen = useRef(state);
  seen.current = state;
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    // O estado pode ter mudado entre o primeiro desenho e esta subscrição (a base de dados pode responder logo).
    if (state !== seen.current) l();
    return () => void listeners.delete(l);
  }, []);
  return state;
}

/* Router mínimo por hash: #/ , #/categories, #/settings, #/analysis, #/new, #/edit/<id> */
export type Route = string;

function readRoute(): Route {
  return location.hash.replace(/^#/, '') || '/';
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
