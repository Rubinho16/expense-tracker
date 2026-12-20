export type FormError = 'amount' | 'dateInvalid' | 'dateRange' | 'category';

function isValidIso(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** Último dia permitido: hoje + 1 ano. */
export function maxAllowedDate(today: string): string {
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(y + 1, m - 1, d);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

export function validateManual(input: {
  amount: number | null;
  date: string;
  categoryId: string | null;
  today: string;
  categoryRequired?: boolean;
}): FormError[] {
  const errors: FormError[] = [];
  if (input.amount === null || !(input.amount > 0)) errors.push('amount');
  if (!isValidIso(input.date)) errors.push('dateInvalid');
  else if (input.date > maxAllowedDate(input.today)) errors.push('dateRange');
  if ((input.categoryRequired ?? true) && !input.categoryId) errors.push('category');
  return errors;
}
