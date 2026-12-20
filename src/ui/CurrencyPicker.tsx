import { useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import { currencyName, FREQUENT_CURRENCIES, searchCurrencies } from '../domain/currencies';
import { Sheet } from './Sheet';

export function CurrencyPicker(props: { value: string; onChange: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const lang = getLanguage();
  const found = searchCurrencies(q, lang);
  const frequent = found.filter((c) => FREQUENT_CURRENCIES.includes(c));
  const rest = found.filter((c) => !FREQUENT_CURRENCIES.includes(c));

  const pick = (c: string) => {
    props.onChange(c);
    setOpen(false);
    setQ('');
  };
  const item = (c: string) => (
    <button type="button" key={c} class={'row-btn' + (c === props.value ? ' selected' : '')} onClick={() => pick(c)}>
      <strong>{c}</strong> <span class="muted">{currencyName(c, lang)}</span>
    </button>
  );

  return (
    <>
      <button type="button" class="currency-btn" aria-label={t('form.currency')} onClick={() => setOpen(true)}>
        {props.value} ▾
      </button>
      {open && (
        <Sheet title={t('form.currency')} onClose={() => setOpen(false)}>
          <input type="text" placeholder={t('currency.search')} value={q} onInput={(e) => setQ(e.currentTarget.value)} />
          {frequent.length > 0 && <div class="group-title">{t('currency.frequent')}</div>}
          {frequent.map(item)}
          {rest.length > 0 && <div class="group-title">{t('currency.all')}</div>}
          {rest.map(item)}
        </Sheet>
      )}
    </>
  );
}
