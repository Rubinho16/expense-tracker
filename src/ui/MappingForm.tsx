import { useMemo, useState } from 'preact/hooks';
import { t } from '../i18n';
import type { ImportProfile } from '../data/types';
import { newId } from '../data/repository';
import { CURRENCIES } from '../domain/currencies';
import { nowIso } from '../domain/clock';
import { headerSignature, type Detection } from '../import/csv';
import { DATE_FORMATS, parseDateTime } from '../import/dates';

type ColKey = keyof ImportProfile['columnMap'];
const FIELDS: { key: ColKey; label: Parameters<typeof t>[0]; required?: boolean }[] = [
  { key: 'date', label: 'mapping.col.date', required: true },
  { key: 'amount', label: 'mapping.col.amount', required: true },
  { key: 'description', label: 'mapping.col.description', required: true },
  { key: 'currency', label: 'mapping.col.currency' },
  { key: 'fee', label: 'mapping.col.fee' },
  { key: 'type', label: 'mapping.col.type' },
  { key: 'state', label: 'mapping.col.state' },
  { key: 'balance', label: 'mapping.col.balance' },
  { key: 'category', label: 'mapping.col.category' },
  { key: 'subcategory', label: 'mapping.col.subcategory' },
];

/** Confirmação do formato de um CSV novo. Acontece uma única vez: o perfil fica guardado. */
export function MappingForm(props: {
  fileName: string;
  detection: Detection;
  onSave: (profile: ImportProfile) => void;
  onCancel: () => void;
}) {
  const d = props.detection;
  const [name, setName] = useState(props.fileName.replace(/\.[^.]+$/, ''));
  const [map, setMap] = useState<Partial<ImportProfile['columnMap']>>(d.columnMap);
  const [dateFormat, setDateFormat] = useState(d.dateFormat ?? DATE_FORMATS[0]);
  const [decimalSep, setDecimalSep] = useState<'.' | ','>(d.decimalSep);
  const [defaultCurrency, setDefaultCurrency] = useState('EUR');
  const [error, setError] = useState('');

  const col = (name?: string) => (name ? d.headers.indexOf(name) : -1);
  const dateSamples = useMemo(() => {
    const i = col(map.date);
    return i < 0 ? [] : d.preview.map((r) => r[i] ?? '').filter(Boolean);
  }, [map.date]);

  const save = () => {
    if (!map.date || !map.amount || !map.description) return setError(t('mapping.err.required'));
    if (dateSamples.length && !dateSamples.every((s) => parseDateTime(s, dateFormat))) return setError(t('mapping.err.date'));
    const columnMap = Object.fromEntries(Object.entries(map).filter(([, v]) => v)) as ImportProfile['columnMap'];
    props.onSave({
      id: newId(),
      name: name.trim() || props.fileName,
      headerSignature: headerSignature(d.headers),
      delimiter: d.delimiter,
      encoding: d.encoding,
      dateFormat,
      decimalSep,
      columnMap,
      options: {
        ignoreStates: ['PENDING', 'REVERTED', 'DECLINED', 'FAILED'],
        transferTypes: [],
        feeHandling: map.fee ? 'separate-expense' : 'ignore',
        defaultCurrency: map.currency ? undefined : defaultCurrency,
        typeValues: 'app',
      },
      updatedAt: nowIso(),
    });
  };

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={props.onCancel}>←</button>
        <h1>{t('mapping.title')}</h1>
      </header>
      <p class="muted">{t('mapping.intro')}</p>

      <div class="form">
        <label>
          {t('mapping.name')}
          <input type="text" value={name} onInput={(e) => setName(e.currentTarget.value)} />
        </label>

        {FIELDS.map((f) => (
          <label key={f.key}>
            {t(f.label)}{f.required ? ' *' : ''}
            <select value={map[f.key] ?? ''} onChange={(e) => setMap({ ...map, [f.key]: e.currentTarget.value || undefined })}>
              <option value="">{t('mapping.none')}</option>
              {d.headers.map((h) => (
                <option key={h} value={h}>{h}</option>
              ))}
            </select>
          </label>
        ))}

        {!map.currency && (
          <label>
            {t('mapping.defaultCurrency')}
            <select value={defaultCurrency} onChange={(e) => setDefaultCurrency(e.currentTarget.value)}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}

        <label>
          {t('mapping.dateFormat')}
          <select value={dateFormat} onChange={(e) => setDateFormat(e.currentTarget.value)}>
            {DATE_FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>

        <label>
          {t('mapping.decimal')}
          <select value={decimalSep} onChange={(e) => setDecimalSep(e.currentTarget.value as '.' | ',')}>
            <option value=".">{t('mapping.decimal.dot')}</option>
            <option value=",">{t('mapping.decimal.comma')}</option>
          </select>
        </label>

        <div>
          <div class="label">{t('mapping.preview')}</div>
          <div class="table-wrap">
            <table class="preview">
              <thead>
                <tr>{d.headers.map((h) => <th key={h}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {d.preview.map((r, i) => (
                  <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {error && <p class="error" role="alert">{error}</p>}
        <div class="actions">
          <button class="btn primary" onClick={save}>{t('mapping.save')}</button>
          <button class="btn" onClick={props.onCancel}>{t('common.cancel')}</button>
        </div>
      </div>
    </main>
  );
}
