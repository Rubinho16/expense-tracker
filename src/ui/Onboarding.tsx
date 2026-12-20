import { useState } from 'preact/hooks';
import { t } from '../i18n';
import { createCategory, RepoError } from '../data/repository';
import { changeSettings, refreshCategories } from './store';
import { SUGGESTIONS } from './categoryDefaults';

export function Onboarding() {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  const toggle = (i: number) => {
    const next = new Set(picked);
    next.has(i) ? next.delete(i) : next.add(i);
    setPicked(next);
  };

  const finish = async (create: boolean) => {
    setBusy(true);
    if (create) {
      for (const i of [...picked].sort((a, b) => a - b)) {
        const s = SUGGESTIONS[i];
        try {
          await createCategory({ name: t(s.key), icon: s.icon, color: s.color });
        } catch (e) {
          if (!(e instanceof RepoError && e.code === 'DUPLICATE_NAME')) throw e;
        }
      }
      await refreshCategories();
    }
    await changeSettings({ onboardingDone: true });
  };

  return (
    <main class="screen onboarding">
      <h1>{t('onboarding.title')}</h1>
      <p class="muted">{t('onboarding.text')}</p>
      <div class="chips">
        {SUGGESTIONS.map((s, i) => (
          <button
            key={s.key}
            class={'chip' + (picked.has(i) ? ' selected' : '')}
            style={{ '--chip-color': s.color }}
            aria-pressed={picked.has(i)}
            onClick={() => toggle(i)}
          >
            <span class="chip-icon">{s.icon}</span> {t(s.key)}
          </button>
        ))}
      </div>
      <div class="actions">
        <button class="btn primary" disabled={busy || picked.size === 0} onClick={() => finish(true)}>
          {t('onboarding.create', { n: picked.size })}
        </button>
        <button class="btn" disabled={busy} onClick={() => finish(false)}>
          {t('onboarding.skip')}
        </button>
      </div>
    </main>
  );
}
