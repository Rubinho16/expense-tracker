import { useEffect, useMemo, useState } from 'preact/hooks';
import { t, tn, getLanguage } from '../i18n';
import type { Transaction } from '../data/types';
import { linkTransfers, listTransactions, restoreTransactions } from '../data/repository';
import { findPairCandidates } from '../domain/pairs';
import { formatMoney } from '../domain/money';
import { bumpData, navigate, showToast, useApp } from './store';

/** Transferências entre contas por ligar: o utilizador confirma os pares sugeridos. */
export function PairsScreen() {
  const { accounts, dataVersion } = useApp();
  const [all, setAll] = useState<Transaction[] | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const lang = getLanguage();

  useEffect(() => {
    void listTransactions().then(setAll);
  }, [dataVersion]);

  const pairs = useMemo(() => (all ? findPairCandidates(all, accounts) : []), [all, accounts]);
  const accName = (id?: string | null) => {
    const a = accounts.find((x) => x.id === id);
    return a ? `${a.icon} ${a.name}` : t('acc.none');
  };
  const chosen = pairs.filter((p) => !off.has(p.a.id));

  const link = async () => {
    const before = await linkTransfers(chosen.map((p) => [p.a.id, p.b.id]));
    bumpData();
    showToast(tn('pairs.linked', chosen.length), { label: t('common.undo'), run: () => void restoreTransactions(before).then(bumpData) }, 8000);
    setOff(new Set());
  };

  const leg = (tx: Transaction) => (
    <span class="pair-leg">
      <span class="muted small-text">{accName(tx.accountId)} · {tx.date}</span>
      <span class="tx-title">{tx.description || '—'}</span>
      <span class={tx.amount > 0 ? 'pos' : ''}>{formatMoney(tx.amount, tx.currency, lang)}</span>
    </span>
  );

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/')}>←</button>
        <h1>{t('pairs.title')}</h1>
      </header>
      <p class="muted">{t('pairs.intro')}</p>
      {all && pairs.length === 0 && <p class="muted">{t('pairs.none')}</p>}
      <ul class="list pairs">
        {pairs.map((p) => (
          <li key={p.a.id} class="row pair-row">
            <input
              type="checkbox"
              aria-label={p.a.description}
              checked={!off.has(p.a.id)}
              onChange={(e) => {
                const n = new Set(off);
                e.currentTarget.checked ? n.delete(p.a.id) : n.add(p.a.id);
                setOff(n);
              }}
            />
            {leg(p.a)}
            <span class="pair-arrow" aria-hidden="true">→</span>
            {leg(p.b)}
          </li>
        ))}
      </ul>
      {pairs.length > 0 && (
        <div class="actions">
          <button class="btn primary" disabled={chosen.length === 0} onClick={() => void link()}>{tn('pairs.link', chosen.length)}</button>
          <p class="muted small-text">{t('pairs.hint')}</p>
        </div>
      )}
    </main>
  );
}
