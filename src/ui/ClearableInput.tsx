import { useRef } from 'preact/hooks';
import { t } from '../i18n';

/** Campo de texto com um ✕ para apagar tudo de uma vez (o teclado continua aberto). */
export function ClearableInput(props: {
  value: string;
  onValue: (v: string) => void;
  ariaLabel: string;
  maxLength?: number;
  placeholder?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span class="clearable">
      <input
        ref={ref}
        type="text"
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        aria-label={props.ariaLabel}
        onInput={(e) => props.onValue(e.currentTarget.value)}
      />
      {props.value && (
        <button
          type="button"
          class="clear-btn"
          aria-label={t('common.clear')}
          // pointerdown + preventDefault: o campo não perde o foco, por isso o teclado do iPhone não fecha
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            props.onValue('');
            ref.current?.focus();
          }}
        >
          ✕
        </button>
      )}
    </span>
  );
}
