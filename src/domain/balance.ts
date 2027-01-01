/**
 * Conferência de saldos. O utilizador escreve de vez em quando o saldo que o banco mostra; cada valor
 * fica guardado (BalanceCheck). Entre dois saldos conferidos, a app soma as transações da conta e compara:
 *
 *   calculado(k) = saldo(k−1) + Σ transações da conta entre a conferência k−1 e a k
 *   diferença(k) = saldo(k) − calculado(k)
 *
 * Cada conferência é um novo ponto de partida, por isso um erro só tem de ser procurado entre as duas
 * últimas. O valor calculado nunca é guardado: editar uma transação antiga atualiza logo as diferenças.
 * Tudo na moeda da conta (as transações noutra moeda não entram). Funções puras.
 */
import type { Account, BalanceCheck, ISODate, Transaction } from '../data/types';
import { round2 } from './money';

export const DEFAULT_REMINDER_DAYS = 7;
export const REMINDER_OPTIONS = [7, 14, 30, 0] as const;

/** Ordem cronológica: pela data e, no mesmo dia, pela hora em que foi registada. */
export const byCheckOrder = (a: BalanceCheck, b: BalanceCheck) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);

/**
 * A transação já está incluída no saldo conferido? Até ao dia da conferência, sim; no próprio dia,
 * só as registadas antes da conferência (uma despesa registada à noite fica para a conferência seguinte).
 */
export const isCovered = (tx: Pick<Transaction, 'date' | 'createdAt'>, check: Pick<BalanceCheck, 'date' | 'createdAt'>): boolean =>
  tx.date < check.date || (tx.date === check.date && tx.createdAt <= check.createdAt);

export type CheckStatus = 'start' | 'ok' | 'mismatch';

export interface CheckResult {
  check: BalanceCheck;
  /** null na primeira conferência (é o ponto de partida). */
  calculated: number | null;
  difference: number | null;
  status: CheckStatus;
  /** Transações entre a conferência anterior e esta (onde procurar a diferença). */
  txs: Transaction[];
}

const inAccount = (account: Pick<Account, 'id' | 'currency'>, txs: Transaction[]) =>
  txs.filter((t) => t.accountId === account.id && t.currency === account.currency);

const sum = (txs: Transaction[]) => round2(txs.reduce((s, t) => s + t.amount, 0));

/** Todas as conferências de uma conta, por ordem cronológica, com o calculado e a diferença. */
export function reconcile(account: Pick<Account, 'id' | 'currency'>, checks: BalanceCheck[], txs: Transaction[]): CheckResult[] {
  const mine = accountLegs(account, txs);
  const ordered = checks.filter((c) => c.accountId === account.id).sort(byCheckOrder);
  return ordered.map((check, k) => {
    if (k === 0) return { check, calculated: null, difference: null, status: 'start', txs: [] };
    const prev = ordered[k - 1];
    const between = mine.filter((t) => !isCovered(t, prev) && isCovered(t, check)).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    const calculated = round2(prev.balance + sum(between));
    const difference = round2(check.balance - calculated);
    return { check, calculated, difference, status: Math.abs(difference) < 0.005 ? 'ok' : 'mismatch', txs: between };
  });
}

/** Saldo calculado agora: o último conferido mais as transações registadas depois dele. */
export function currentBalance(account: Pick<Account, 'id' | 'currency'>, checks: BalanceCheck[], txs: Transaction[]): { balance: number; since: BalanceCheck; txs: Transaction[] } | null {
  const last = checks.filter((c) => c.accountId === account.id).sort(byCheckOrder).at(-1);
  if (!last) return null;
  const after = accountLegs(account, txs).filter((t) => !isCovered(t, last));
  return { balance: round2(last.balance + sum(after)), since: last, txs: after };
}

const daysBetween = (from: ISODate, to: ISODate) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export type AccountBalanceStatus =
  | { kind: 'never' }
  | { kind: 'ok'; days: number; last: CheckResult }
  | { kind: 'mismatch'; days: number; last: CheckResult };

/** Estado mostrado no ecrã Contas: conta a última conferência (a primeira, ponto de partida, conta como verificada). */
export function accountStatus(results: CheckResult[], today: ISODate): AccountBalanceStatus {
  const last = results.at(-1);
  if (!last) return { kind: 'never' };
  const days = Math.max(0, daysBetween(last.check.date, today));
  return last.status === 'mismatch' ? { kind: 'mismatch', days, last } : { kind: 'ok', days, last };
}

/**
 * Lembrete de conferir o saldo: quando passaram os dias escolhidos para a conta desde a última conferência
 * (ou ainda não houve nenhuma). Adiado ("lembrar amanhã") até à data `balanceSnoozedUntil`.
 * Devolve os dias desde a última conferência (null = nunca conferida), ou undefined se não for preciso lembrar.
 */
export function reminderDue(account: Pick<Account, 'id' | 'balanceReminderDays' | 'balanceSnoozedUntil'>, checks: BalanceCheck[], today: ISODate): { days: number | null } | undefined {
  const every = account.balanceReminderDays ?? DEFAULT_REMINDER_DAYS;
  if (every <= 0) return undefined;
  if (account.balanceSnoozedUntil && today < account.balanceSnoozedUntil) return undefined;
  const last = checks.filter((c) => c.accountId === account.id).sort(byCheckOrder).at(-1);
  if (!last) return { days: null };
  const days = daysBetween(last.date, today);
  return days >= every ? { days } : undefined;
}

/** Lê um saldo escrito pelo utilizador (pode ser negativo: "-12,50"). */
export function parseBalance(input: string, parseAmount: (s: string) => number | null): number | null {
  const s = input.trim();
  const neg = /^[-−]/.test(s);
  const n = parseAmount(neg ? s.slice(1) : s);
  return n === null ? null : neg ? -n : n;
}

/* ───────────── Património (net worth) ───────────── */

/**
 * Movimentos de uma conta: os dela, mais os que vêm de outras contas com esta como "outra conta" e que só têm
 * uma ponta registada: investimentos (esta é a corretora) e transferências não ligadas (sem `transferPairId`).
 * Sinal trocado: o que sai da conta de origem entra aqui. Na moeda da conta. Uma transferência ligada já tem
 * as duas pontas, por isso não se repete.
 */
export function accountLegs(account: Pick<Account, 'id' | 'currency'>, txs: Transaction[]): Transaction[] {
  const oneLeg = (t: Transaction) => t.type === 'investment' || (t.type === 'transfer' && !t.transferPairId);
  const mirrored = txs
    .filter((t) => oneLeg(t) && t.counterAccountId === account.id && t.accountId !== account.id && t.currency === account.currency)
    .map((t) => ({ ...t, accountId: account.id, amount: -t.amount, amountBase: -t.amountBase }));
  return [...inAccount(account, txs), ...mirrored];
}

export interface NetWorth {
  /** Património em EUR (a parte do utilizador) no fim de cada data; null antes do ponto zero, nas datas futuras ou sem contas no total. */
  values: (number | null)[];
  /** Contas fora do total: sem saldo conferido, ou noutra moeda sem taxa de câmbio conhecida. */
  missing: Account[];
}

/**
 * Património a partir do ponto zero (o primeiro saldo conferido). Antes dele não se calcula nada: o histórico
 * antigo pode estar incompleto (contas fechadas, meses não importados).
 * Cada conta parte do saldo conferido mais recente até essa data e soma as transações registadas depois dele;
 * cada nova conferência volta a acertar o valor. Uma conta conferida pela primeira vez depois do ponto zero
 * recua a partir dessa primeira conferência.
 * Os investimentos só têm uma ponta (a saída na conta de origem): na corretora indicada em `counterAccountId`
 * contam como entrada (ver `accountLegs`), para o mesmo dinheiro não contar nas duas contas.
 * Conta a parte do utilizador (`Account.share`) e converte para EUR com `toEur`.
 * `dates` por ordem crescente; null = data futura.
 */
export function netWorthSeries(
  dates: (ISODate | null)[],
  accounts: Account[],
  checks: BalanceCheck[],
  txs: Transaction[],
  toEur: (amount: number, currency: string) => number | null,
): NetWorth {
  const ids = new Set(accounts.map((a) => a.id));
  const since = checks.filter((c) => ids.has(c.accountId)).reduce<ISODate | null>((m, c) => (!m || c.date < m ? c.date : m), null);
  const out: (number | null)[] = dates.map((d) => (d === null || !since || d < since ? null : 0));
  const missing: Account[] = [];
  for (const a of accounts) {
    const mineChecks = checks.filter((c) => c.accountId === a.id).sort(byCheckOrder);
    if (!mineChecks.length || toEur(1, a.currency) === null) {
      missing.push(a);
      continue;
    }
    const legs = accountLegs(a, txs);
    // Saldo em D a partir de uma conferência: o conferido, menos o que já estava nele, mais o que aconteceu até D.
    const covered = new Map(mineChecks.map((c) => [c.id, sum(legs.filter((t) => isCovered(t, c)))]));
    const upTo = (d: ISODate) => sum(legs.filter((t) => t.date <= d));
    dates.forEach((d, i) => {
      if (d === null || out[i] === null) return;
      const anchor = mineChecks.filter((c) => c.date <= d).at(-1) ?? mineChecks[0];
      const bal = anchor.balance - (covered.get(anchor.id) ?? 0) + upTo(d);
      out[i] = (out[i] as number) + (toEur(bal * a.share, a.currency) ?? 0);
    });
  }
  const none = missing.length === accounts.length;
  return { values: out.map((v) => (v === null || none ? null : round2(v))), missing };
}
