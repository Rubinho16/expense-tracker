/** Relógio injetável: permite testes determinísticos. */
let override: Date | null = null;

export function setClock(d: Date | null): void {
  override = d;
}

export function now(): Date {
  return override ? new Date(override.getTime()) : new Date();
}

export function nowIso(): string {
  return now().toISOString();
}

/** Data local (não UTC) no formato YYYY-MM-DD. */
export function toLocalIsoDate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function todayIso(): string {
  return toLocalIsoDate(now());
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return toLocalIsoDate(new Date(y, m - 1, d + days));
}
