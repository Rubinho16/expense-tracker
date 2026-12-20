/** Ditado por voz (Web Speech API). Tudo opcional: sem suporte, o botão não aparece. */

interface SpeechResultLike {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechResultLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => RecognitionLike;

function ctor(): RecognitionCtor | null {
  const w = globalThis as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const speechSupported = (): boolean => ctor() !== null;

export interface Recognizer {
  start(): void;
  stop(): void;
}

export function createRecognizer(
  lang: string,
  h: { onText: (text: string) => void; onEnd: () => void; onDenied: () => void; onFail: () => void },
): Recognizer | null {
  const C = ctor();
  if (!C) return null;
  const r = new C();
  r.lang = lang;
  r.continuous = false;
  r.interimResults = false;
  r.onresult = (e) => {
    const text = Array.from(e.results as ArrayLike<ArrayLike<{ transcript: string }>>)
      .map((alt) => alt[0]?.transcript ?? '')
      .join(' ')
      .trim();
    if (text) h.onText(text);
  };
  r.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') h.onDenied();
    else if (e.error !== 'no-speech' && e.error !== 'aborted') h.onFail();
  };
  r.onend = () => h.onEnd();
  return { start: () => r.start(), stop: () => r.stop() };
}

export const speechLang = (ui: string): string => (ui === 'en' ? 'en-US' : 'pt-PT');
