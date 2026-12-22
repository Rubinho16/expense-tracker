import type { Settings, Transaction } from '../data/types';

export const REMINDER_DAYS = 7;
const DAY_MS = 86_400_000;

export interface Reminder {
  /** Dias desde o último backup, ou desde a transação mais antiga se nunca houve backup. */
  days: number;
  never: boolean;
}

export function daysSince(iso: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / DAY_MS));
}

/**
 * Lembrete discreto: passaram 7 dias sem backup E há transações novas desde então.
 * Se nunca houve backup, conta desde a transação mais antiga.
 */
export function backupReminder(settings: Settings | null, txs: Transaction[], now: Date): Reminder | null {
  if (!settings?.backupReminderEnabled || txs.length === 0) return null;
  const last = settings.lastBackupAt;
  if (last) {
    const days = daysSince(last, now);
    if (days < REMINDER_DAYS) return null;
    return txs.some((t) => t.updatedAt > last) ? { days, never: false } : null;
  }
  const oldest = txs.reduce((m, t) => (t.createdAt < m ? t.createdAt : m), txs[0].createdAt);
  const days = daysSince(oldest, now);
  return days >= REMINDER_DAYS ? { days, never: true } : null;
}
