import { useRef, useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import { createRecognizer, speechLang, speechSupported, type Recognizer } from '../domain/speech';

/**
 * Botão de ditado. Não aparece se o browser não suporta a API ou se o utilizador recusou o microfone.
 * Nota iOS: o Safari expõe a API mas pode falhar numa PWA instalada. Nesse caso o botão desativa-se
 * sozinho e o utilizador pode usar o microfone do teclado do iOS.
 */
export function MicButton(props: { onText: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const [hidden, setHidden] = useState(!speechSupported());
  const [message, setMessage] = useState('');
  const rec = useRef<Recognizer | null>(null);

  if (hidden && !message) return null;

  const toggle = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    setMessage('');
    rec.current = createRecognizer(speechLang(getLanguage()), {
      onText: props.onText,
      onEnd: () => setListening(false),
      onDenied: () => {
        setListening(false);
        setHidden(true);
        setMessage(t('voice.denied'));
      },
      onFail: () => {
        setListening(false);
        setMessage(t('voice.error'));
      },
    });
    if (!rec.current) {
      setHidden(true);
      return;
    }
    try {
      rec.current.start();
      setListening(true);
      navigator.vibrate?.(30);
    } catch {
      setMessage(t('voice.error'));
    }
  };

  return (
    <>
      {!hidden && (
        <button
          type="button"
          class={'mic-btn' + (listening ? ' listening' : '')}
          aria-label={listening ? t('voice.stop') : t('voice.start')}
          aria-pressed={listening}
          onClick={toggle}
        >
          🎤
        </button>
      )}
      {listening && <span class="sr-only" role="status">{t('voice.listening')}</span>}
      {message && <p class="error mic-msg" role="status">{message}</p>}
    </>
  );
}
