import { useEffect, useState } from 'preact/hooks';
import { t, type Key } from '../i18n';
import { now, nowIso } from '../domain/clock';
import { prepareExport, type ExportBundle, type ExportChoice } from '../export/files';
import { daysSince } from '../export/reminder';
import { downloadFiles, shareOrDownload, type ShareOutcome } from '../export/share';
import { changeSettings, navigate, useApp } from './store';
import { RestoreSection } from './RestoreSection';
import { TemplateButton } from './TemplateButton';
import { xlsxLabels } from './xlsxLabels';

const CHOICES: { id: ExportChoice; label: Key; hint: Key }[] = [
  { id: 'both', label: 'backup.optBoth', hint: 'backup.optBothHint' },
  { id: 'excel', label: 'backup.optExcel', hint: 'backup.optExcelHint' },
  { id: 'backup', label: 'backup.optBackup', hint: 'backup.optBackupHint' },
];

function lastBackupText(iso: string | null): string {
  if (!iso) return t('backup.never');
  const d = daysSince(iso, now());
  const when = d === 0 ? t('backup.today') : d === 1 ? t('backup.dayOne') : t('backup.dayMany', { n: d });
  return t('backup.last', { when });
}

export function BackupScreen() {
  const { settings, dataVersion } = useApp();
  const [choice, setChoice] = useState<ExportChoice>('both');
  const [prepared, setPrepared] = useState<{ key: string; bundle: ExportBundle } | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  // Os ficheiros são preparados antes do toque em "Partilhar": o Safari exige que a partilha aconteça logo no toque.
  // Cada pacote fica ligado à opção para que foi preparado: nunca se partilha o pacote de uma opção anterior.
  const key = `${choice}:${dataVersion}:${settings?.language}`;
  const bundle = prepared?.key === key ? prepared.bundle : null;
  useEffect(() => {
    let alive = true;
    setError('');
    prepareExport(choice, xlsxLabels())
      .then((b) => alive && setPrepared({ key, bundle: b }))
      .catch(() => alive && setError(t('backup.error')));
    return () => {
      alive = false;
    };
  }, [key]);

  const record = async (b: ExportBundle, outcome: ShareOutcome) => {
    if (outcome === 'cancelled') return; // fechar o menu de partilha não conta como backup
    if (b.includesBackup) await changeSettings({ lastBackupAt: nowIso() });
    setMessage(outcome === 'shared' ? t('backup.doneShared') : t('backup.doneDownloaded'));
  };

  const onShare = () => {
    if (!bundle) return;
    const b = bundle;
    setMessage('');
    void shareOrDownload(b.files, t('app.name')).then((o) => record(b, o)); // chamada síncrona dentro do toque
  };

  const onDownload = () => {
    if (!bundle) return;
    setMessage('');
    downloadFiles(bundle.files);
    void record(bundle, 'downloaded');
  };

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/settings')}>←</button>
        <h1>{t('backup.title')}</h1>
      </header>

      <section class="card">
        <h2>{t('backup.what')}</h2>
        <div class="opts" role="radiogroup" aria-label={t('backup.what')}>
          {CHOICES.map((c) => (
            <button
              key={c.id}
              class={'opt' + (choice === c.id ? ' on' : '')}
              role="radio"
              aria-checked={choice === c.id}
              onClick={() => setChoice(c.id)}
            >
              <strong>{t(c.label)}</strong>
              <span class="muted small-text">{t(c.hint)}</span>
            </button>
          ))}
        </div>

        <div class="actions">
          <button class="btn primary" disabled={!bundle} onClick={onShare}>
            {bundle ? `⤴ ${t('backup.share')}` : t('backup.preparing')}
          </button>
          <button class="btn" disabled={!bundle} onClick={onDownload}>⬇ {t('backup.download')}</button>
        </div>
        <p class="muted small-text">{t('backup.shareHint')}</p>
        {error && <p class="error" role="alert">{error}</p>}
        {message && <p class="ok-msg" role="status">{message}</p>}
        <p class="muted" id="last-backup">{lastBackupText(settings?.lastBackupAt ?? null)}</p>
      </section>

      <section class="card">
        <label class="switch">
          <input
            type="checkbox"
            checked={settings?.backupReminderEnabled ?? true}
            onChange={(e) => void changeSettings({ backupReminderEnabled: e.currentTarget.checked })}
          />
          <span>
            <strong>{t('backup.reminder')}</strong>
            <span class="muted small-text block">{t('backup.reminderText')}</span>
          </span>
        </label>
      </section>

      <RestoreSection />

      <section class="card form">
        <h2>{t('tpl.title')}</h2>
        <p class="muted">{t('tpl.text')}</p>
        <TemplateButton />
      </section>
    </main>
  );
}
