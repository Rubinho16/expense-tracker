import type { Key } from '../i18n';

export const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#64748b', '#78716c'];

export interface Suggestion {
  key: Key;
  icon: string;
  color: string;
}

export const SUGGESTIONS: Suggestion[] = [
  { key: 'cat.suggest.home', icon: '🏠', color: '#3b82f6' },
  { key: 'cat.suggest.groceries', icon: '🛒', color: '#22c55e' },
  { key: 'cat.suggest.transport', icon: '🚆', color: '#f97316' },
  { key: 'cat.suggest.restaurants', icon: '🍽️', color: '#ef4444' },
  { key: 'cat.suggest.subscriptions', icon: '📺', color: '#8b5cf6' },
  { key: 'cat.suggest.health', icon: '💊', color: '#14b8a6' },
  { key: 'cat.suggest.leisure', icon: '🎬', color: '#ec4899' },
  { key: 'cat.suggest.shopping', icon: '🛍️', color: '#eab308' },
  { key: 'cat.suggest.travel', icon: '✈️', color: '#64748b' },
];
