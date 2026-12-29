/**
 * Escolha do período da Análise numa janela: o ano (grelha de anos), o mês (◀ ano ▶ e os 12 meses)
 * ou as datas (calendário: toca no primeiro dia e depois no último). Ano e mês aplicam-se ao tocar;
 * as datas com "Aplicar". Nada depois de hoje.
 */
import { useState } from 'preact/hooks';
import { t } from '../i18n';
import type { ISODate } from '../data/types';
import { addDays } from '../domain/clock';
import { pad2 } from '../domain/text';
import { Sheet } from './Sheet';

export type PickKind = 'year' | 'month' | 'custom';

const cap = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
const monthName = (lang: string, m: number, style: 'long' | 'short') =>
  cap(new Intl.DateTimeFormat(lang, { month: style }).format(new Date(2024, m, 1)).replace('.', ''));
export const shortDate = (iso: string, lang: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(y, m - 1, d)).replace('.', '');
};

function Nav(props: { label: string; canPrev: boolean; canNext: boolean; onStep: (n: number) => void }) {
  return (
    <div class="pk-nav">
      <button type="button" class="icon-btn" aria-label={t('an.prev')} disabled={!props.canPrev} onClick={() => props.onStep(-1)}>◀</button>
      <strong>{props.label}</strong>
      <button type="button" class="icon-btn" aria-label={t('an.next')} disabled={!props.canNext} onClick={() => props.onStep(1)}>▶</button>
    </div>
  );
}

export function PeriodPicker(props: {
  kind: PickKind;
  /** Ano, mês ("AAAA-MM") e datas atuais, para abrir no sítio certo. */
  year: number;
  month: string;
  from: string;
  to: string;
  today: ISODate;
  /** Ano da primeira transação (o primeiro da grelha). */
  firstYear: number;
  lang: string;
  onYear: (year: number) => void;
  onMonth: (month: string) => void;
  onDates: (from: ISODate, to: ISODate) => void;
  onClose: () => void;
}) {
  const ty = Number(props.today.slice(0, 4));
  const tm = props.today.slice(0, 7);
  const first = Math.min(props.firstYear, ty);
  const title = t(props.kind === 'year' ? 'an.pickYear' : props.kind === 'month' ? 'an.pickMonth' : 'an.pickDates');

  // Mês: o ano mostrado muda com ◀ ▶ sem mudar nada até se escolher um mês.
  const [viewY, setViewY] = useState(Number(props.month.slice(0, 4)));
  // Datas: o mês mostrado no calendário e a escolha em curso.
  const [cal, setCal] = useState((props.from || props.today).slice(0, 7));
  const [from, setFrom] = useState(props.from);
  const [to, setTo] = useState(props.to);

  let body;
  if (props.kind === 'year') {
    const years = Array.from({ length: ty - first + 1 }, (_, i) => ty - i);
    body = (
      <div class="pk-grid">
        {years.map((y) => (
          <button key={y} type="button" class={'pk-cell' + (y === props.year ? ' on' : '')} aria-pressed={y === props.year} onClick={() => props.onYear(y)}>
            {y}
          </button>
        ))}
      </div>
    );
  } else if (props.kind === 'month') {
    body = (
      <>
        <Nav label={String(viewY)} canPrev={viewY > first} canNext={viewY < ty} onStep={(n) => setViewY(viewY + n)} />
        <div class="pk-grid">
          {Array.from({ length: 12 }, (_, i) => {
            const key = `${viewY}-${pad2(i + 1)}`;
            return (
              <button key={key} type="button" class={'pk-cell' + (key === props.month ? ' on' : '')} aria-pressed={key === props.month} disabled={key > tm} onClick={() => props.onMonth(key)}>
                {monthName(props.lang, i, 'long')}
              </button>
            );
          })}
        </div>
      </>
    );
  } else {
    const [cy, cm] = cal.split('-').map(Number);
    const start = `${cal}-01`;
    const offset = (new Date(cy, cm - 1, 1).getDay() + 6) % 7; // semana começa à segunda
    const days = new Date(cy, cm, 0).getDate();
    const step = (n: number) => {
      const d = new Date(cy, cm - 1 + n, 1);
      setCal(`${d.getFullYear()}-${pad2(d.getMonth() + 1)}`);
    };
    const tap = (iso: ISODate) => {
      if (!from || to) {
        setFrom(iso);
        setTo('');
      } else if (iso < from) {
        setTo(from);
        setFrom(iso);
      } else setTo(iso);
    };
    const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(props.lang, { weekday: 'narrow' }).format(new Date(2024, 0, 1 + i)));
    body = (
      <>
        <div class="pk-dates">
          <span class={from ? '' : 'empty'}>📅 {from ? shortDate(from, props.lang) : t('an.dateFrom')}</span>
          <span class={to ? '' : 'empty'}>📅 {to ? shortDate(to, props.lang) : t('an.dateTo')}</span>
        </div>
        <Nav label={`${monthName(props.lang, cm - 1, 'long')} ${cy}`} canPrev={cy > first || cm > 1} canNext={cal < tm} onStep={step} />
        <div class="pk-cal">
          {weekdays.map((w, i) => (
            <span key={'w' + i} class="pk-wd">{w}</span>
          ))}
          {Array.from({ length: offset }, (_, i) => (
            <span key={'e' + i} />
          ))}
          {Array.from({ length: days }, (_, i) => {
            const iso = addDays(start, i);
            const end = iso === from || iso === to;
            const inside = !!from && !!to && iso > from && iso < to;
            return (
              <button key={iso} type="button" class={'pk-day' + (end ? ' on' : inside ? ' in' : '')} aria-pressed={end} disabled={iso > props.today} onClick={() => tap(iso)}>
                {i + 1}
              </button>
            );
          })}
        </div>
        <button type="button" class="btn primary pk-apply" disabled={!from || !to} onClick={() => props.onDates(from, to)}>
          {t('an.apply')}
        </button>
      </>
    );
  }
  return (
    <Sheet title={title} onClose={props.onClose}>
      {body}
    </Sheet>
  );
}
