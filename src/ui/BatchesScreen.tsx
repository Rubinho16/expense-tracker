import { useEffect, useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import type { ImportBatch } from '../data/types';
import { deleteBatch, listBatchesWithCounts, restoreBatch } from '../data/repository';
import { bumpData, navigate, showToast, useApp } from './store';
import { Sheet } from './Sheet';

/** Histórico de importações: permite apagar de uma vez as transações de uma importação (com "Desfazer"). */
export function BatchesScreen() {
  const { dataVersion } = useApp();
  const [items, setItems] = useState<{ batch: ImportBatch; count: number }[] | null>(null);
  const [confirm, setConfirm] = useState<{ batch: ImportBatch; count: number } | null>(null);
  const lang = getLanguage();

  useEffect(() => {
    void listBatchesWithCounts().then(setItems);
  }, [dataVersion]);

  const remove = async (batch: ImportBatch) => {
    setConfirm(null);
    const removed = await deleteBatch(batch.id);
    bumpData();
    showToast(
      t('batches.deleted', { n: removed.transactions.length }),
      { label: t('common.undo'), run: () => void restoreBatch(removed).then(bumpData) },
      8000,
    );
  };

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/settings')}>←</button>
        <h1>{t('batches.title')}</h1>
      </header>
      <p class="muted">{t('batches.intro')}</p>
      {items && items.length === 0 && <p class="muted">{t('batches.empty')}</p>}
      <ul class="list">
        {(items ?? []).map(({ batch, count }) => (
          <li key={batch.id} class="row batch-row">
            <span class="grow">
              <span class="tx-title block">{batch.fileName}</span>
              <span class="muted small-text">
                {new Date(batch.importedAt).toLocaleString(lang, { dateStyle: 'short', timeStyle: 'short' })} · {t('batches.count', { n: count })}
              </span>
            </span>
            <button class="btn small danger-outline" disabled={count === 0} onClick={() => setConfirm({ batch, count })}>
              {t('common.delete')}
            </button>
          </li>
        ))}
      </ul>

      {confirm && (
        <Sheet title={t('batches.confirmTitle')} onClose={() => setConfirm(null)}>
          <div class="form">
            <p>{t('batches.confirmText', { n: confirm.count, file: confirm.batch.fileName })}</p>
            <div class="actions">
              <button class="btn danger" onClick={() => void remove(confirm.batch)}>{t('batches.delete', { n: confirm.count })}</button>
              <button class="btn" onClick={() => setConfirm(null)}>{t('common.cancel')}</button>
            </div>
          </div>
        </Sheet>
      )}
    </main>
  );
}
