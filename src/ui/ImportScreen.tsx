import { useEffect, useRef, useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import type { ImportDraft, ImportProfile } from '../data/types';
import { deleteDraft, getDraft, listCategories, listDescriptionRules, listProfiles, listRules, saveDraft, saveProfile } from '../data/repository';
import { applyDescriptionRules, resolveFileCategories } from '../import/draftOps';
import type { RawTable } from '../import/csv';
import { TemplateButton } from './TemplateButton';
import { decodeCsv, detectFormat, findProfile, readTable, type Detection } from '../import/csv';
import { buildDraft } from '../import/draft';
import { navigate, useApp } from './store';
import { AccountList } from './AccountPicker';
import { MappingForm } from './MappingForm';
import { ValidationWindow } from './ValidationWindow';

type Phase =
  | { kind: 'loading' }
  | { kind: 'pick' }
  | { kind: 'working' }
  | { kind: 'mapping'; fileName: string; text: string; detection: Detection }
  | { kind: 'account'; fileName: string; text: string; profile: ImportProfile; table?: RawTable; accountId: string | null | undefined }
  | { kind: 'validate'; draft: ImportDraft };

export function ImportScreen() {
  const { accounts } = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void (async () => {
      const d = await getDraft();
      if (!d) return setPhase({ kind: 'pick' });
      // Regras de descrição criadas entretanto também se aplicam às linhas por validar.
      // ...e as categorias do ficheiro que, entretanto, já existam.
      const next = resolveFileCategories(applyDescriptionRules(d, await listDescriptionRules(), await listRules()), await listCategories());
      if (next !== d) await saveDraft(next);
      setPhase({ kind: 'validate', draft: next });
    })();
  }, []);

  /** Pergunta sempre de que conta é o ficheiro (ou nenhuma). Sugere a última conta usada com este formato. */
  const startWith = async (fileName: string, text: string, profile: ImportProfile, table?: RawTable) => {
    const saved = (await listProfiles()).find((p) => p.id === profile.id);
    const last = saved?.lastAccountId ?? profile.lastAccountId ?? null;
    const accountId = last && accounts.some((a) => a.id === last) ? last : undefined;
    setPhase({ kind: 'account', fileName, text, profile, table, accountId });
  };

  const build = async (fileName: string, text: string, profile: ImportProfile, table: RawTable | undefined, accountId: string | null) => {
    setPhase({ kind: 'working' });
    const draft = await buildDraft({ fileName, text, table, profile, accountId, language: getLanguage() });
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
      const bytes = new Uint8Array(await file.arrayBuffer());
      // Ficheiros Excel: a biblioteca só é carregada quando é precisa.
      const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
      if (isZip || /\.xlsx$/i.test(file.name)) {
        const { readXlsxTable } = await import('../import/xlsxImport');
        const x = await readXlsxTable(bytes, file.name);
        if (!x.ok) {
          setError(t(x.reason === 'empty' ? 'import.xlsxEmpty' : 'import.xlsxNotTemplate'));
          return setPhase({ kind: 'pick' });
        }
        return await startWith(file.name, '', x.profile, x.table);
      }
      const { text, encoding } = decodeCsv(bytes);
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
  if (phase.kind === 'account') {
    const p = phase;
    return (
      <main class="screen">
        <header class="screen-head">
          <button class="icon-btn" aria-label={t('common.back')} onClick={() => setPhase({ kind: 'pick' })}>←</button>
          <h1>{t('import.title')}</h1>
        </header>
        <section class="card form">
          <p><strong>{t('acc.importQuestion')}</strong></p>
          <p class="muted small-text">{p.fileName}</p>
          <AccountList accounts={accounts} selected={p.accountId} noneLabel={t('acc.importNone')} onPick={(id) => setPhase({ ...p, accountId: id })} />
          {!accounts.length && <p class="muted small-text">{t('acc.importNoAccounts')}</p>}
          <button class="btn primary" disabled={p.accountId === undefined} onClick={() => p.accountId !== undefined && void build(p.fileName, p.text, p.profile, p.table, p.accountId)}>{t('acc.continue')}</button>
        </section>
      </main>
    );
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
            accept=".csv,text/csv,text/plain,.txt,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label={t('import.choose')}
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (f) void onFile(f);
            }}
          />
          <button class="btn primary" onClick={() => input.current?.click()}>{t('import.choose')}</button>
          {error && <p class="error" role="alert">{error}</p>}
          <h2 class="tpl-title">{t('tpl.title')}</h2>
          <p class="muted small-text">{t('tpl.text')}</p>
          <TemplateButton />
        </div>
      )}
    </main>
  );
}

/** Descarta o rascunho pendente (usado pelo aviso no ecrã Transações). */
export const discardDraft = () => deleteDraft();
