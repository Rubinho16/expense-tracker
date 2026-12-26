/** Relógio injetável: permite testes determinísticos. */
import { pad2 } from './text';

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
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Distância em dias entre duas datas YYYY-MM-DD (sempre positiva). */
export const daysApart = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

export function todayIso(): string {
  return toLocalIsoDate(now());
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return toLocalIsoDate(new Date(y, m - 1, d + days));
}
