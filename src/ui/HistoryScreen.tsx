/**
 * Histórico: as últimas transações adicionadas (pela ordem em que foram registadas ou importadas)
 * e as apagadas da lista, guardadas durante 60 dias, que se podem repor.
 */
import { useEffect, useState } from 'preact/hooks';
import { getLanguage, t, tn } from '../i18n';
import type { Transaction, TrashedTransaction } from '../data/types';
import { emptyTrash, listTransactions, listTrash, restoreFromTrash, TRASH_DAYS } from '../data/repository';
import { formatMoney } from '../domain/money';
import { displayName } from '../domain/txList';
import { ConfirmSheet } from './ConfirmSheet';
import { bumpData, navigate, showToast, useApp } from './store';

type Tab = 'added' | 'deleted';
const PAGE = 50;

export function HistoryScreen() {
  const { dataVersion } = useApp();
  const [tab, setTab] = useState<Tab>('added');
  const [added, setAdded] = useState<Transaction[] | null>(null);
  const [trash, setTrash] = useState<TrashedTransaction[] | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const lang = getLanguage();
  const when = (iso: string) => new Date(iso).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' });

  useEffect(() => {
    void listTransactions().then((txs) => setAdded([...txs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))));
    void listTrash().then(setTrash);
  }, [dataVersion]);

  const restore = async (item: TrashedTransaction) => {
    await restoreFromTrash([item.id]);
    bumpData();
    showToast(t('hist.restored'));
  };

  const row = (tx: Transaction, meta: string) => (
    <span class="grow">
      <span class="tx-title block">{displayName(tx)}</span>
      <span class="muted small-text">{meta}</span>
    </span>
  );
  const amount = (tx: Transaction) => <span class={'amt' + (tx.amount > 0 ? ' pos' : '')}>{formatMoney(tx.amount, tx.currency, lang)}</span>;

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/settings')}>←</button>
        <h1>{t('hist.title')}</h1>
      </header>

      <div class="an-seg hist-tabs" role="tablist">
        {(['added', 'deleted'] as Tab[]).map((x) => (
          <button key={x} type="button" role="tab" class={tab === x ? 'on' : ''} aria-selected={tab === x} onClick={() => setTab(x)}>
            {t(x === 'added' ? 'hist.added' : 'hist.deleted')}
          </button>
        ))}
      </div>

      {tab === 'added' ? (
        <>
          <p class="muted small-text">{t('hist.addedIntro')}</p>
          {added && added.length === 0 && <p class="muted">{t('tx.empty')}</p>}
          <ul class="list">
            {(added ?? []).slice(0, limit).map((tx) => (
              <li key={tx.id}>
                <button type="button" class="row hist-row" onClick={() => navigate(`/edit/${tx.id}`)}>
                  {row(tx, `${t(tx.source === 'csv' ? 'hist.imported' : 'hist.manual', { when: when(tx.createdAt) })} · ${tx.date}`)}
                  {amount(tx)}
                </button>
              </li>
            ))}
          </ul>
          {added && added.length > limit && <button class="btn" onClick={() => setLimit(limit + PAGE)}>{t('tx.more')}</button>}
        </>
      ) : (
        <>
          <p class="muted small-text">{t('hist.deletedIntro', { n: TRASH_DAYS })}</p>
          {trash && trash.length === 0 && <p class="muted">{t('hist.deletedEmpty')}</p>}
          <ul class="list">
            {(trash ?? []).map((item) => (
              <li key={item.id} class="row hist-row">
                {row(item.tx, `${t('hist.deletedAt', { when: when(item.deletedAt) })} · ${item.tx.date}`)}
                {amount(item.tx)}
                <button class="btn small" onClick={() => void restore(item)}>{t('hist.restore')}</button>
              </li>
            ))}
          </ul>
          {trash && trash.length > 0 && (
            <button class="btn danger-outline" onClick={() => setConfirmEmpty(true)}>{t('hist.empty')}</button>
          )}
        </>
      )}

      {confirmEmpty && (
        <ConfirmSheet
          text={tn('hist.emptyConfirm', trash?.length ?? 0)}
          confirmLabel={t('hist.empty')}
          onConfirm={async () => {
            await emptyTrash();
            setConfirmEmpty(false);
            bumpData();
          }}
          onCancel={() => setConfirmEmpty(false)}
        />
      )}
    </main>
  );
}
