import { useRef, useState } from 'preact/hooks';
import { t, getLanguage, type Key } from '../i18n';
import { SCHEMA_VERSION } from '../data/types';
import { BackupError, readBackup, restoreBackup, type ParsedBackup, type RestoreMode, type RestoreResult } from '../export/backup';
import { prepareBackupFile } from '../export/files';
import { downloadFiles } from '../export/share';
import { reloadAll } from './store';
import { Sheet } from './Sheet';

const ERROR_KEY: Record<string, Key> = {
  NOT_ZIP: 'restore.err.notZip',
  MISSING_FILES: 'restore.err.missing',
  BAD_MANIFEST: 'restore.err.manifest',
  WRONG_APP: 'restore.err.app',
  BAD_CHECKSUM: 'restore.err.checksum',
  TOO_NEW: 'restore.err.tooNew',
  BAD_DATA: 'restore.err.data',
};

/** 1243 -> "1 243" (pt) ou "1,243" (en). O pt-PT do Intl não agrupa milhares abaixo de 10 000. */
function fmtInt(n: number, lang: string): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'en' ? ',' : '\u00a0');
}

type State = { kind: 'idle' } | { kind: 'reading' } | { kind: 'ready'; parsed: ParsedBackup } | { kind: 'working' } | { kind: 'done'; result: RestoreResult };

export function RestoreSection() {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [error, setError] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const lang = getLanguage();

  const onFile = async (file: File) => {
    setError('');
    setState({ kind: 'reading' });
    try {
      const parsed = await readBackup(new Uint8Array(await file.arrayBuffer()));
      setState({ kind: 'ready', parsed });
    } catch (e) {
      setError(t(e instanceof BackupError ? (ERROR_KEY[e.code] ?? 'restore.err.generic') : 'restore.err.generic'));
      setState({ kind: 'idle' });
    }
  };

  const run = async (parsed: ParsedBackup, mode: RestoreMode) => {
    setConfirmReplace(false);
    setUnderstood(false);
    setState({ kind: 'working' });
    try {
      const result = await restoreBackup(parsed.data, mode); // atómico
      await reloadAll();
      setState({ kind: 'done', result });
    } catch {
      setError(t('restore.err.generic'));
      setState({ kind: 'ready', parsed });
    }
  };

  const downloadCurrent = async () => downloadFiles([await prepareBackupFile()]);
  const line = (key: Key, r: { added: number; updated: number; ignored: number }) => t(key, { a: r.added, u: r.updated, i: r.ignored });

  const parsed = state.kind === 'ready' ? state.parsed : null;
  return (
    <section class="card">
      <h2>{t('restore.title')}</h2>
      <p class="muted">{t('restore.intro')}</p>
      <input
        ref={input}
        type="file"
        class="sr-only"
        accept=".zip,application/zip"
        aria-label={t('restore.choose')}
        onChange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void onFile(f);
        }}
      />
      <button class="btn" onClick={() => input.current?.click()} disabled={state.kind === 'reading' || state.kind === 'working'}>
        {state.kind === 'reading' ? t('restore.reading') : state.kind === 'working' ? t('restore.working') : `⬆ ${t('restore.choose')}`}
      </button>
      {error && <p class="error" role="alert">{error}</p>}

      {parsed && (
        <div class="form restore-ready">
          <p role="status">
            <strong>
              {t('restore.summary', {
                date: new Date(parsed.manifest.exportedAt).toLocaleDateString(lang),
                tx: fmtInt(parsed.manifest.counts.transactions, lang),
                cat: fmtInt(parsed.manifest.counts.categories, lang),
                rules: fmtInt(parsed.manifest.counts.rules, lang),
              })}
            </strong>
          </p>
          {parsed.fromVersion < SCHEMA_VERSION && <p class="muted small-text">{t('restore.migrated')}</p>}
          <div class="actions">
            <button class="btn primary" onClick={() => void run(parsed, 'merge')}>
              {t('restore.merge')}
              <span class="small-text block">{t('restore.mergeHint')}</span>
            </button>
            <button class="btn danger-outline" onClick={() => setConfirmReplace(true)}>
              {t('restore.replace')}
              <span class="small-text block">{t('restore.replaceHint')}</span>
            </button>
          </div>
        </div>
      )}

      {confirmReplace && parsed && (
        <Sheet title={t('restore.replaceTitle')} onClose={() => setConfirmReplace(false)}>
          <div class="form">
            <p>{t('restore.replaceWarn')}</p>
            <button class="btn" onClick={() => void downloadCurrent()}>⬇ {t('restore.downloadCurrent')}</button>
            <label class="switch">
              <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.currentTarget.checked)} />
              <span>{t('restore.confirmCheck')}</span>
            </label>
            <div class="actions">
              <button class="btn danger" disabled={!understood} onClick={() => void run(parsed, 'replace')}>{t('restore.doReplace')}</button>
              <button class="btn" onClick={() => setConfirmReplace(false)}>{t('common.cancel')}</button>
            </div>
          </div>
        </Sheet>
      )}

      {state.kind === 'done' && (
        <Sheet title={t('restore.doneTitle')} onClose={() => setState({ kind: 'idle' })}>
          <div class="form">
            <p>{line('restore.resultTx', state.result.transactions)}</p>
            <p>{line('restore.resultCat', state.result.categories)}</p>
            <p>{line('restore.resultRules', state.result.rules)}</p>
            <p>{line('restore.resultDescRules', state.result.descriptionRules)}</p>
            {state.result.balanceChecks.added + state.result.balanceChecks.updated + state.result.balanceChecks.ignored > 0 && <p>{line('restore.resultChecks', state.result.balanceChecks)}</p>}
            <button class="btn primary" onClick={() => setState({ kind: 'idle' })}>{t('v.done')}</button>
          </div>
        </Sheet>
      )}
    </section>
  );
}
