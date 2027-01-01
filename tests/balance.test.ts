import { beforeEach, describe, expect, it } from 'vitest';
import { resetDbForTests } from '../src/data/db';
import {
  addBalanceCheck, addTransaction, createAccount, deleteAccount, deleteTransactions, listBalanceChecks, listTransactions, undoAccountDeletion, updateTransaction,
  type NewTransaction,
} from '../src/data/repository';
import type { Account, BalanceCheck, Transaction } from '../src/data/types';
import { accountStatus, currentBalance, isCovered, parseBalance, reconcile, reminderDue } from '../src/domain/balance';
import { parseAmount } from '../src/domain/money';
import { collectBackupData, restoreBackup } from '../src/export/backup';

const acc = { id: 'a', currency: 'EUR' } as Pick<Account, 'id' | 'currency'>;
let seq = 0;
const tx = (o: Partial<Transaction>): Transaction =>
  ({
    id: `t${++seq}`, accountId: 'a', date: '2026-12-02', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '', fxPending: false,
    type: 'expense', categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null,
    createdAt: '2026-12-02T12:00:00.000Z', updatedAt: '', ...o,
  }) as Transaction;
const check = (date: string, balance: number, createdAt = `${date}T23:00:00.000Z`): BalanceCheck => ({ id: `c${++seq}`, accountId: 'a', date, balance, createdAt, updatedAt: createdAt });

describe('reconcile (função pura)', () => {
  it('a primeira conferência é o ponto de partida; as seguintes somam as transações entre as duas', () => {
    const r = reconcile(acc, [check('2026-12-01', 1000), check('2026-12-05', 970)], [tx({ amount: -20 }), tx({ amount: -10, date: '2026-12-04' })]);
    expect(r[0]).toMatchObject({ status: 'start', calculated: null });
    expect(r[1]).toMatchObject({ status: 'ok', calculated: 970, difference: 0 });
    expect(r[1].txs).toHaveLength(2);
  });
  it('critério: despesa de 8,87 € registada duas vezes dá uma diferença de +8,87', () => {
    const r = reconcile(acc, [check('2026-12-01', 100), check('2026-12-05', 91.13)], [tx({ amount: -8.87 }), tx({ amount: -8.87 })]);
    expect(r[1]).toMatchObject({ status: 'mismatch', calculated: 82.26, difference: 8.87 });
    expect(r[1].txs.map((x) => x.amount)).toEqual([-8.87, -8.87]);
  });
  it('critério: despesa de 20 € registada como receita dá uma diferença de −40', () => {
    const r = reconcile(acc, [check('2026-12-01', 100), check('2026-12-05', 80)], [tx({ amount: 20, type: 'income' })]);
    expect(r[1]).toMatchObject({ status: 'mismatch', calculated: 120, difference: -40 });
  });
  it('cada conferência parte da anterior: um erro antigo não arrasta as seguintes', () => {
    const r = reconcile(acc, [check('2026-12-01', 100), check('2026-12-05', 91.13), check('2026-12-10', 81.13)], [
      tx({ amount: -8.87 }), tx({ amount: -8.87 }), // duplicado entre a 1.ª e a 2.ª
      tx({ amount: -10, date: '2026-12-08' }),
    ]);
    expect(r.map((x) => x.status)).toEqual(['start', 'mismatch', 'ok']);
  });
  it('transferências, comissões e investimentos contam com o sinal real; outra moeda ou outra conta não', () => {
    const r = reconcile(acc, [check('2026-12-01', 1000), check('2026-12-05', 700 - 1.5 - 200 + 50)], [
      tx({ amount: -300, type: 'transfer' }),
      tx({ amount: -1.5, merchant: 'COMISSAO' }),
      tx({ amount: -200, type: 'investment' }),
      tx({ amount: 50, type: 'income', share: 0.5 }), // conta o total, não a parte
      tx({ amount: -5000, currency: 'HUF' }),
      tx({ amount: -99, accountId: 'outra' }),
    ]);
    expect(r[1]).toMatchObject({ status: 'ok', difference: 0 });
  });
  it('no próprio dia, só contam as registadas antes da conferência', () => {
    const c = check('2026-12-05', 100, '2026-12-05T10:00:00.000Z');
    expect(isCovered({ date: '2026-12-05', createdAt: '2026-12-05T09:00:00.000Z' }, c)).toBe(true);
    expect(isCovered({ date: '2026-12-05', createdAt: '2026-12-05T18:00:00.000Z' }, c)).toBe(false);
    expect(isCovered({ date: '2026-12-04', createdAt: '2026-12-09T18:00:00.000Z' }, c)).toBe(true);
    // a despesa registada à noite fica para a conferência seguinte
    const r = reconcile(acc, [check('2026-12-01', 120), c, check('2026-12-06', 90)], [
      tx({ amount: -20, date: '2026-12-03' }),
      tx({ amount: -10, date: '2026-12-05', createdAt: '2026-12-05T18:00:00.000Z' }),
    ]);
    expect(r.map((x) => x.status)).toEqual(['start', 'ok', 'ok']);
  });
  it('saldo calculado agora: último conferido mais o registado depois', () => {
    const now = currentBalance(acc, [check('2026-12-01', 100)], [tx({ amount: -20 }), tx({ amount: 5, date: '2026-11-30' })]);
    expect(now).toMatchObject({ balance: 80 });
    expect(now!.txs).toHaveLength(1);
    expect(currentBalance(acc, [], [])).toBeNull();
  });
  it('estado da conta e dias desde a última conferência', () => {
    expect(accountStatus([], '2026-12-10')).toEqual({ kind: 'never' });
    const ok = reconcile(acc, [check('2026-12-01', 100)], []);
    expect(accountStatus(ok, '2026-12-10')).toMatchObject({ kind: 'ok', days: 9 });
    const bad = reconcile(acc, [check('2026-12-01', 100), check('2026-12-03', 50)], []);
    expect(accountStatus(bad, '2026-12-03')).toMatchObject({ kind: 'mismatch', days: 0 });
  });
  it('lembrete: frequência por conta, desligado, adiado até amanhã', () => {
    const a = { id: 'a' };
    expect(reminderDue(a, [], '2026-12-10')).toEqual({ days: null });
    expect(reminderDue(a, [check('2026-12-04', 1)], '2026-12-10')).toBeUndefined(); // 6 dias < 7
    expect(reminderDue(a, [check('2026-12-01', 1)], '2026-12-10')).toEqual({ days: 9 });
    expect(reminderDue({ ...a, balanceReminderDays: 14 }, [check('2026-12-01', 1)], '2026-12-10')).toBeUndefined();
    expect(reminderDue({ ...a, balanceReminderDays: 0 }, [], '2026-12-10')).toBeUndefined();
    expect(reminderDue({ ...a, balanceSnoozedUntil: '2026-12-11' }, [], '2026-12-10')).toBeUndefined();
    expect(reminderDue({ ...a, balanceSnoozedUntil: '2026-12-11' }, [], '2026-12-11')).toEqual({ days: null });
  });
  it('lê saldos negativos e com vírgula', () => {
    expect(parseBalance('1.234,56', parseAmount)).toBe(1234.56);
    expect(parseBalance('-12,5', parseAmount)).toBe(-12.5);
    expect(parseBalance('abc', parseAmount)).toBeNull();
  });
});

describe('conferências guardadas (repositório)', () => {
  beforeEach(() => {
    resetDbForTests(`bal-${Math.random()}`);
  });
  const nt = (o: Partial<NewTransaction>): NewTransaction => ({
    date: '2026-12-02', amount: -10, currency: 'EUR', amountBase: -10, fxRate: 1, fxRateDate: '', fxPending: false, type: 'expense',
    categoryId: null, description: 'x', merchant: null, source: 'manual', importBatchId: null, importHash: null, classification: null, ...o,
  });
  it('critério: editar uma transação antiga atualiza o estado das conferências seguintes', async () => {
    const a = await createAccount({ name: 'Activo' });
    await addBalanceCheck({ accountId: a.id, date: '2026-12-01', balance: 100 });
    const t1 = await addTransaction(nt({ accountId: a.id, amount: 20, type: 'income' })); // devia ser −20
    await addBalanceCheck({ accountId: a.id, date: '2026-12-05', balance: 80 });
    const status = async () => reconcile(a, await listBalanceChecks(a.id), await listTransactions()).map((r) => r.status);
    expect(await status()).toEqual(['start', 'mismatch']);
    await updateTransaction(t1.id, { amount: -20, amountBase: -20, type: 'expense' });
    expect(await status()).toEqual(['start', 'ok']);
    await deleteTransactions([t1.id]);
    expect(await status()).toEqual(['start', 'mismatch']);
  });
  it('apagar a conta apaga os saldos; desfazer repõe-nos; o backup leva-os', async () => {
    const a = await createAccount({ name: 'Activo' });
    await addBalanceCheck({ accountId: a.id, date: '2026-12-01', balance: 100 });
    const backup = await collectBackupData();
    expect(backup.balanceChecks).toHaveLength(1);
    const del = await deleteAccount(a.id, { moveTo: null });
    expect(await listBalanceChecks()).toEqual([]);
    await undoAccountDeletion(del);
    expect(await listBalanceChecks(a.id)).toHaveLength(1);
    // restaurar noutro dispositivo
    resetDbForTests(`bal2-${Math.random()}`);
    const res = await restoreBackup(backup, 'merge');
    expect(res.balanceChecks).toMatchObject({ added: 1 });
    expect(await listBalanceChecks(a.id)).toHaveLength(1);
  });
});

describe('transferências entre contas no saldo', () => {
  const b = { id: 'b', currency: 'EUR' } as Pick<Account, 'id' | 'currency'>;
  const checkB = (date: string, balance: number): BalanceCheck => ({ ...check(date, balance), accountId: 'b' });
  it('10 € de A para B (só com a ponta de A registada) entram em B', () => {
    const t = tx({ type: 'transfer', amount: -10, counterAccountId: 'b', date: '2026-12-03' });
    const r = reconcile(b, [checkB('2026-12-01', 100), checkB('2026-12-05', 110)], [t]);
    expect(r[1]).toMatchObject({ calculated: 110, difference: 0, status: 'ok' });
    expect(currentBalance(b, [checkB('2026-12-01', 100)], [t])?.balance).toBe(110);
  });
  it('uma transferência ligada (as duas pontas registadas) não conta duas vezes', () => {
    const out = tx({ type: 'transfer', amount: -10, counterAccountId: 'b', transferPairId: 'p1', date: '2026-12-03' });
    const inn = tx({ type: 'transfer', amount: 10, accountId: 'b', counterAccountId: 'a', transferPairId: 'p1', date: '2026-12-03' });
    const r = reconcile(b, [checkB('2026-12-01', 100), checkB('2026-12-05', 110)], [out, inn]);
    expect(r[1]).toMatchObject({ calculated: 110, status: 'ok' });
  });
  it('a conta de origem continua a descontar', () => {
    const t = tx({ type: 'transfer', amount: -10, counterAccountId: 'b', date: '2026-12-03' });
    const r = reconcile(acc, [check('2026-12-01', 50), check('2026-12-05', 40)], [t]);
    expect(r[1]).toMatchObject({ calculated: 40, status: 'ok' });
  });
});
