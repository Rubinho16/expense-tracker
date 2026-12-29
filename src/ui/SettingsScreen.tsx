import { useEffect, useState } from 'preact/hooks';
import { t } from '../i18n';
import type { Language } from '../data/types';
import { SCHEMA_VERSION } from '../data/types';
import { changeSettings, navigate, useApp } from './store';

export function SettingsScreen() {
  const { settings } = useApp();
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, []);

  if (!settings) return null;
  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/')}>←</button>
        <h1>{t('settings.title')}</h1>
      </header>

      <section class="card form">
        <label>
          {t('settings.language')}
          <select value={settings.language} onChange={(e) => changeSettings({ language: e.currentTarget.value as Language })}>
            <option value="pt-PT">Português (PT)</option>
            <option value="en">English</option>
          </select>
        </label>
      </section>

      <section class="card actions">
        <button class="btn" onClick={() => navigate('/accounts')}>🏦 {t('acc.title')}</button>
        <button class="btn" onClick={() => navigate('/pairs')}>🔗 {t('pairs.title')}</button>
        <button class="btn" onClick={() => navigate('/categories')}>🏷️ {t('settings.categories')}</button>
        <button class="btn" onClick={() => navigate('/rules')}>🧠 {t('settings.rules')}</button>
        <button class="btn" onClick={() => navigate('/desc-rules')}>✏️ {t('settings.descRules')}</button>
        <button class="btn" onClick={() => navigate('/import')}>⬆ {t('settings.importCsv')}</button>
        <button class="btn" onClick={() => navigate('/batches')}>🗂️ {t('settings.batches')}</button>
        <button class="btn" onClick={() => navigate('/history')}>🕒 {t('hist.title')}</button>
        <button class="btn" onClick={() => navigate('/backup')}>💾 {t('backup.title')}</button>
      </section>

      <section class="card">
        <h2>{t('settings.storage')}</h2>
        {persisted !== null && <p class="muted">{persisted ? t('settings.storagePersisted') : t('settings.storageNotPersisted')}</p>}
        <p class="muted small-text">{t('settings.version', { v: SCHEMA_VERSION })}</p>
      </section>
    </main>
  );
}
