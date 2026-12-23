import { useState } from 'preact/hooks';
import { t } from '../i18n';
import type { Account } from '../data/types';
import { Sheet } from './Sheet';

/** Lista de contas para escolher (inclui "Sem conta"). */
/** selected undefined = nada escolhido ainda. noneLabel substitui "Sem conta". */
export function AccountList(props: { accounts: Account[]; selected: string | null | undefined; onPick: (id: string | null) => void; noneLabel?: string }) {
  return (
    <div class="acc-list" role="radiogroup" aria-label={t('acc.title')}>
      {props.accounts.map((a) => (
        <button key={a.id} type="button" role="radio" aria-checked={props.selected === a.id} class={'row-btn' + (props.selected === a.id ? ' selected' : '')} onClick={() => props.onPick(a.id)}>
          <span class="dot" style={{ background: a.color }}>{a.icon}</span> <strong>{a.name}</strong>
        </button>
      ))}
      <button type="button" role="radio" aria-checked={props.selected === null} class={'row-btn' + (props.selected === null ? ' selected' : '')} onClick={() => props.onPick(null)}>
        <span class="dot" style={{ background: '#94a3b8' }}>·</span> <span class="muted">{props.noneLabel ?? t('acc.none')}</span>
      </button>
    </div>
  );
}

/** Seletor pequeno de conta (como o da moeda). Só aparece quando há contas. */
export function AccountPicker(props: { accounts: Account[]; value: string | null; onChange: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  if (!props.accounts.length) return null;
  const cur = props.accounts.find((a) => a.id === props.value);
  return (
    <>
      <button type="button" class="currency-btn acc-btn" aria-label={t('acc.pick')} onClick={() => setOpen(true)}>
        {cur ? `${cur.icon} ${cur.name}` : t('acc.none')} ▾
      </button>
      {open && (
        <Sheet title={t('acc.pick')} onClose={() => setOpen(false)}>
          <AccountList
            accounts={props.accounts}
            selected={props.value}
            onPick={(id) => {
              props.onChange(id);
              setOpen(false);
            }}
          />
        </Sheet>
      )}
    </>
  );
}
