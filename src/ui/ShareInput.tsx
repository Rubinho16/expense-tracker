import { t } from '../i18n';

/** A parte do utilizador: 100%, 50% ou outra percentagem. Valor de 0 a 1. */
export function ShareInput(props: { value: number; onChange: (v: number) => void; label?: string }) {
  const pct = Math.round(props.value * 100);
  const preset = pct === 100 || pct === 50;
  return (
    <div class="share-input">
      <span class="label">{props.label ?? t('share.label')}</span>
      <div class="seg">
        <button type="button" class={'btn small' + (pct === 100 ? ' on' : '')} onClick={() => props.onChange(1)}>100%</button>
        <button type="button" class={'btn small' + (pct === 50 ? ' on' : '')} onClick={() => props.onChange(0.5)}>50%</button>
        <label class={'pct' + (!preset ? ' on' : '')}>
          <input
            type="text"
            inputMode="numeric"
            aria-label={t('share.other')}
            value={preset ? '' : String(pct)}
            placeholder={t('share.otherShort')}
            onInput={(e) => {
              const n = Number(e.currentTarget.value.replace(',', '.'));
              if (Number.isFinite(n) && n >= 0 && n <= 100) props.onChange(Math.round(n * 10) / 1000);
            }}
          />
          %
        </label>
      </div>
    </div>
  );
}
