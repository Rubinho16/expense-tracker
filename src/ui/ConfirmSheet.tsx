import { useState } from 'preact/hooks';
import { t } from '../i18n';
import { Sheet } from './Sheet';

/** Pergunta "Tens a certeza?" antes de apagar ou descartar alguma coisa. */
export function ConfirmSheet(props: { text: string; confirmLabel?: string; onConfirm: () => void | Promise<void>; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={t('confirm.title')} onClose={props.onCancel}>
      <div class="form confirm-sheet">
        <p>{props.text}</p>
        <div class="actions">
          <button
            type="button"
            class="btn danger confirm-yes"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await props.onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {props.confirmLabel ?? t('common.delete')}
          </button>
          <button type="button" class="btn" onClick={props.onCancel}>{t('common.cancel')}</button>
        </div>
      </div>
    </Sheet>
  );
}
