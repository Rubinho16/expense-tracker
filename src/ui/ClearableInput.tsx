import { useRef, useState } from 'preact/hooks';
import { t } from '../i18n';

/**
 * Campo de texto com um ✕ para apagar tudo de uma vez (o teclado continua aberto).
 * Com `suggestions`, mostra por baixo uma lista para escolher com um toque enquanto se escreve.
 */
export function ClearableInput(props: {
  value: string;
  onValue: (v: string) => void;
  ariaLabel: string;
  maxLength?: number;
  placeholder?: string;
  suggestions?: string[];
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const list = focused ? (props.suggestions ?? []) : [];
  return (
    <span class="clearable">
      <input
        ref={ref}
        type="text"
        value={props.value}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        aria-label={props.ariaLabel}
        autoComplete="off"
        aria-autocomplete={props.suggestions ? 'list' : undefined}
        onInput={(e) => props.onValue(e.currentTarget.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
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
      {list.length > 0 && (
        <ul class="suggest" role="listbox" aria-label={t('form.suggestions')}>
          {list.map((s) => (
            <li key={s}>
              <button
                type="button"
                role="option"
                aria-selected="false"
                // sem perder o foco: o teclado não fecha ao escolher
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => props.onValue(s)}
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
