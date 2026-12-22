import { useEffect, useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import type { TemplateLabels } from '../export/template';
import { shareOrDownload, XLSX_MIME } from '../export/share';
import { useApp } from './store';

function labels(): TemplateLabels {
  return {
    sheetTransactions: t('tpl.sheetTransactions'),
    sheetCategories: t('tpl.sheetCategories'),
    sheetHelp: t('tpl.sheetHelp'),
    date: t('x.date'),
    description: t('x.description'),
    amount: t('x.amount'),
    currency: t('x.currency'),
    category: t('x.category'),
    subcategory: t('x.subcategory'),
    type: t('x.type'),
    help: (['tpl.help0', 'tpl.help1', 'tpl.help2', 'tpl.help3', 'tpl.help4', 'tpl.help5', 'tpl.help6', 'tpl.help7', 'tpl.help8', 'tpl.help9'] as const).map((k) => t(k)),
  };
}

/**
 * Descarrega (ou partilha, no iPhone) o modelo de importação com os nomes atuais das categorias.
 * O ficheiro é preparado antes do toque: o Safari só abre o menu de partilha se for logo no toque.
 */
export function TemplateButton() {
  const { categories, settings } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setFile(null);
    import('../export/template')
      .then(async ({ buildTemplateXlsx, templateFileName }) => {
        const bytes = await buildTemplateXlsx(categories, labels());
        if (alive) setFile(new File([bytes as BlobPart], templateFileName(getLanguage()), { type: XLSX_MIME }));
      })
      .catch(() => alive && setError(t('backup.error')));
    return () => {
      alive = false;
    };
  }, [categories, settings?.language]);

  return (
    <>
      <button class="btn" disabled={!file} onClick={() => file && void shareOrDownload([file], t('tpl.title'))}>
        ⬇ {t('tpl.download')}
      </button>
      {error && <p class="error" role="alert">{error}</p>}
    </>
  );
}
