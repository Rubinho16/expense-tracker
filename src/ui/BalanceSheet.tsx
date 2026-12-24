import { useEffect, useMemo, useState } from 'preact/hooks';
import { t, tn, getLanguage } from '../i18n';
import type { Account, BalanceCheck, Transaction } from '../data/types';
import { addBalanceCheck, deleteBalanceCheck, listBalanceChecks, listTransactions, restoreBalanceCheck } from '../data/repository';
import { currentBalance, parseBalance, reconcile, type CheckResult } from '../domain/balance';
import { todayIso } from '../domain/clock';
import { formatMoney, parseAmount } from '../domain/money';
import { displayName } from '../domain/txList';
import { bumpData, navigate, showToast, useApp } from './store';
import { Sheet } from './Sheet';
import { ConfirmSheet } from './ConfirmSheet';

/**
 * Conferir o saldo de uma conta: escrever o saldo do banco (fica guardado) e ver o histórico.
 * Cada saldo é o ponto de partida do seguinte; uma diferença só tem de ser procurada nas transações
 * entre as duas conferências.
 */
export function BalanceSheet(props: { account: Account; onClose: () => void; showCause?: boolean }) {
  const { account } = props;
  const { dataVersion } = useApp();
  const lang = getLanguage();
  const [checks, setChecks] = useState<BalanceCheck[] | null>(null);
  const [txs, setTxs] = useState<Transaction[]>([]);
  const [text, setText] = useState('');
  const [date, setDate] = useState(todayIso());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<BalanceCheck | null>(null);
  const money = (n: number) => formatMoney(n, account.currency, lang);
  const signedMoney = (n: number) => (n > 0 ? '+' : '') + money(n);

  useEffect(() => {
    void Promise.all([listBalanceChecks(account.id), listTransactions({ accountIds: [account.id] })]).then(([c, x]) => {
      setChecks(c);
      setTxs(x);
    });
  }, [account.id, dataVersion]);

  const results = useMemo(() => (checks ? reconcile(account, checks, txs) : []), [account, checks, txs]);
  const now = useMemo(() => (checks ? currentBalance(account, checks, txs) : null), [account, checks, txs]);
  // "Ver causa": abre logo as transações da última diferença.
  useEffect(() => {
    if (props.showCause && open === null) {
      const last = results.at(-1);
      if (last?.status === 'mismatch') setOpen(last.check.id);
    }
  }, [results, props.showCause]);

  const save = async (e: Event) => {
    e.preventDefault();
    const balance = parseBalance(text, parseAmount);
    if (balance === null) return setError(t('bal.err'));
    setError('');
    setBusy(true);
    try {
      const c = await addBalanceCheck({ accountId: account.id, date: date || todayIso(), balance });
      const r = reconcile(account, [...(checks ?? []), c], txs).find((x) => x.check.id === c.id)!;
      setText('');
      setDate(todayIso());
      bumpData();
      if (r.status === 'start') showToast(t('bal.savedStart'));
      else if (r.status === 'ok') showToast(t('bal.savedOk'));
      else {
        showToast(t('bal.savedDiff', { amount: signedMoney(r.difference!) }));
        setOpen(c.id);
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async (c: BalanceCheck) => {
    await deleteBalanceCheck(c.id);
    bumpData();
    showToast(t('bal.deleted'), { label: t('common.undo'), run: () => void restoreBalanceCheck(c).then(bumpData) }, 8000);
  };

  const statusText = (r: CheckResult) =>
    r.status === 'start' ? t('bal.start') : r.status === 'ok' ? t('bal.ok') : t('bal.diff', { amount: signedMoney(r.difference!) });

  return (
    <Sheet title={t('bal.title', { name: account.name })} onClose={props.onClose}>
      <form class="form bal-form" onSubmit={save}>
        {now && (
          <div class="bal-now">
            <strong>{t('bal.calculatedNow', { amount: money(now.balance) })}</strong>
            <span class="muted small-text block">{now.txs.length ? tn('bal.calculatedSince', now.txs.length, { date: now.since.date }) : t('bal.calculatedNone', { date: now.since.date })}</span>
          </div>
        )}
        <label>
          {t('bal.actual', { cur: account.currency })}
          <input type="text" inputMode="decimal" class="bal-input" value={text} autoFocus placeholder="0,00" onInput={(e) => setText(e.currentTarget.value)} />
          <span class="muted small-text block">{checks && checks.length === 0 ? t('bal.firstHint') : t('bal.actualHint')}</span>
        </label>
        <label>
          {t('bal.date')}
          <input type="date" value={date} max={todayIso()} onInput={(e) => setDate(e.currentTarget.value)} />
        </label>
        {error && <p class="error" role="alert">{error}</p>}
        <button type="submit" class="btn primary" disabled={busy || !text.trim()}>{t('bal.save')}</button>
      </form>

      <h3 class="bal-h">{t('bal.history')}</h3>
      {checks && results.length === 0 && <p class="muted small-text">{t('bal.historyEmpty')}</p>}
      <ul class="list bal-history">
        {[...results].reverse().map((r) => (
          <li key={r.check.id} class={'bal-item st-' + r.status}>
            <div class="bal-line">
              <span class="grow">
                <span class="block">{r.check.date} · <strong>{money(r.check.balance)}</strong></span>
                <span class={'small-text bal-st st-' + r.status}>
                  {statusText(r)}
                  {r.status === 'mismatch' && <span class="muted"> · {t('bal.calculated', { amount: money(r.calculated!) })}</span>}
                </span>
              </span>
              <button type="button" class="icon-btn" aria-label={t('bal.deleteCheck')} title={t('bal.deleteCheck')} onClick={() => setToDelete(r.check)}>✕</button>
            </div>
            {r.status === 'mismatch' && (
              <button type="button" class="link-btn small-text" onClick={() => setOpen(open === r.check.id ? null : r.check.id)}>
                {open === r.check.id ? t('bal.hideTx') : tn('bal.showTx', r.txs.length)}
              </button>
            )}
            {open === r.check.id && (
              <div class="bal-cause">
                <p class="muted small-text">{r.txs.length ? t('bal.diffHint') : t('bal.noTx')}</p>
                <ul class="bal-txs">
                  {r.txs.map((x) => (
                    <li key={x.id}>
                      <button type="button" class="bal-tx" onClick={() => navigate(`/edit/${x.id}`)}>
                        <span class="muted small-text">{x.date}</span>
                        <span class="grow">{displayName(x) || '—'}</span>
                        <span class={x.amount > 0 ? 'pos' : ''}>{signedMoney(x.amount)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        ))}
      </ul>
      {toDelete && (
        <ConfirmSheet
          text={t('confirm.balance', { date: toDelete.date, amount: money(toDelete.balance) })}
          onConfirm={() => {
            const c = toDelete;
            setToDelete(null);
            return remove(c);
          }}
          onCancel={() => setToDelete(null)}
        />
      )}
    </Sheet>
  );
}

/** "há 3 dias" / "hoje". */
export const agoText = (days: number) => (days <= 0 ? t('bal.today') : tn('bal.daysAgo', days));
