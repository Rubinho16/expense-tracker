import { useEffect, useRef, useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import type { ImportDraft, ImportProfile } from '../data/types';
import { deleteDraft, getDraft, listDescriptionRules, listProfiles, listRules, saveDraft, saveProfile } from '../data/repository';
import { applyDescriptionRules } from '../import/draftOps';
import { decodeCsv, detectFormat, findProfile, readTable, type Detection } from '../import/csv';
import { buildDraft } from '../import/draft';
import { navigate } from './store';
import { MappingForm } from './MappingForm';
import { ValidationWindow } from './ValidationWindow';

type Phase =
  | { kind: 'loading' }
  | { kind: 'pick' }
  | { kind: 'working' }
  | { kind: 'mapping'; fileName: string; text: string; detection: Detection }
  | { kind: 'validate'; draft: ImportDraft };

export function ImportScreen() {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void (async () => {
      const d = await getDraft();
      if (!d) return setPhase({ kind: 'pick' });
      // Regras de descrição criadas entretanto também se aplicam às linhas por validar.
      const next = applyDescriptionRules(d, await listDescriptionRules(), await listRules());
      if (next !== d) await saveDraft(next);
      setPhase({ kind: 'validate', draft: next });
    })();
  }, []);

  const startWith = async (fileName: string, text: string, profile: ImportProfile) => {
    setPhase({ kind: 'working' });
    const draft = await buildDraft({ fileName, text, profile, language: getLanguage() });
    if (draft.rows.length === 0 && draft.errors.length === 0) {
      setError(t('import.noData'));
      return setPhase({ kind: 'pick' });
    }
    await saveDraft(draft); // rascunho (não são transações): sobrevive a fechar a app
    setPhase({ kind: 'validate', draft });
  };

  const onFile = async (file: File) => {
    setError('');
    setPhase({ kind: 'working' });
    try {
      const { text, encoding } = decodeCsv(new Uint8Array(await file.arrayBuffer()));
      const table = readTable(text);
      if (table.rows.length === 0) {
        setError(t('import.noData'));
        return setPhase({ kind: 'pick' });
      }
      const profile = findProfile(table.headers, await listProfiles());
      if (profile) await startWith(file.name, text, profile);
      else setPhase({ kind: 'mapping', fileName: file.name, text, detection: detectFormat(text, encoding) });
    } catch {
      setError(t('import.readError'));
      setPhase({ kind: 'pick' });
    }
  };

  if (phase.kind === 'validate') {
    return <ValidationWindow initial={phase.draft} onFinished={() => navigate('/')} onExit={() => navigate('/')} />;
  }
  if (phase.kind === 'mapping') {
    return (
      <MappingForm
        fileName={phase.fileName}
        detection={phase.detection}
        onCancel={() => setPhase({ kind: 'pick' })}
        onSave={async (profile) => {
          await saveProfile(profile);
          await startWith(phase.fileName, phase.text, profile);
        }}
      />
    );
  }

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/')}>←</button>
        <h1>{t('import.title')}</h1>
      </header>
      {phase.kind === 'loading' || phase.kind === 'working' ? (
        <p class="muted">{phase.kind === 'working' ? t('import.reading') : t('common.loading')}</p>
      ) : (
        <div class="card form">
          <p class="muted">{t('import.hint')}</p>
          <input
            ref={input}
            type="file"
            class="sr-only"
            accept=".csv,text/csv,text/plain,.txt"
            aria-label={t('import.choose')}
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (f) void onFile(f);
            }}
          />
          <button class="btn primary" onClick={() => input.current?.click()}>{t('import.choose')}</button>
          {error && <p class="error" role="alert">{error}</p>}
        </div>
      )}
    </main>
  );
}

/** Descarta o rascunho pendente (usado pelo aviso no ecrã Transações). */
export const discardDraft = () => deleteDraft();
