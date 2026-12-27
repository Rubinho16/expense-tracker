/**
 * Módulo 2: Análise. Só lê dados (através do repositório) e mostra totais, categorias, evolução e
 * investimentos do período escolhido, comparados com o período anterior. As contas estão em src/domain/analysis.ts.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getLanguage, t, tn, type Key } from '../i18n';
import type { Category, Transaction } from '../data/types';
import { listTransactions } from '../data/repository';
import {
  buckets, canStepForward, change, chartRange, chartStep, cumulative, defaultPeriod, effectiveRange, expensesByCategory, inRange, OPEN_START,
  PERIOD_KINDS, periodBounds, previousRange, STEPS, stepPeriod, totals, type AnalysisPeriod, type Bucket, type Step, type Totals,
} from '../domain/analysis';
import { todayIso } from '../domain/clock';
import { formatMoney } from '../domain/money';
import { navigate, useApp } from './store';
import { EMPTY_FILTERS, NONE, saveFilters, type TxFilters } from './txFilters';

type Series = 'expense' | 'income' | 'balance' | 'invested';
const SERIES: Series[] = ['expense', 'income', 'balance', 'invested'];
type View = 'bars' | 'lines';
const VIEWS: View[] = ['bars', 'lines'];

const KEY = 'analysis-period';
/** O período fica guardado na sessão (sair do separador e voltar não o perde). */
function loadPeriod(): AnalysisPeriod {
  const fallback = defaultPeriod(todayIso());
  try {
    const raw = sessionStorage.getItem(KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<AnalysisPeriod>) : null;
    if (saved && PERIOD_KINDS.includes(saved.kind as AnalysisPeriod['kind'])) return { ...fallback, ...saved };
  } catch {
    /* sem armazenamento */
  }
  return fallback;
}

/** Variação face ao período anterior. `upIsGood`: subir é bom (receitas) ou mau (despesas). */
function Delta(props: { cur: number; prev: number | undefined; upIsGood: boolean }) {
  if (props.prev === undefined) return null;
  const pct = change(props.cur, props.prev);
  if (pct === null) return null;
  const tone = pct === 0 ? '' : pct > 0 === props.upIsGood ? ' good' : ' bad';
  return <span class={'delta' + tone}>{pct > 0 ? '▲' : pct < 0 ? '▼' : '='} {Math.abs(pct)}%</span>;
}

export function AnalysisScreen() {
  const { categories, dataVersion } = useApp();
  const [all, setAll] = useState<Transaction[] | null>(null);
  const [p, setP] = useState<AnalysisPeriod>(loadPeriod);
  const [series, setSeries] = useState<Series>('expense');
  const [view, setView] = useState<View>('bars');
  const [open, setOpen] = useState<string | null>(null);
  const lang = getLanguage();
  const money = (n: number) => formatMoney(n, 'EUR', lang);
  const day = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(y, m - 1, d));
  };
  const today = todayIso();

  useEffect(() => {
    listTransactions().then(setAll);
  }, [dataVersion]);
  useEffect(() => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(p));
    } catch {
      /* sem armazenamento */
    }
  }, [p]);

  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const range = useMemo(() => effectiveRange(periodBounds(p), today), [p, today]);
  const prevRange = range && range.from !== OPEN_START ? previousRange(range) : null;

  const data = useMemo(() => {
    const txs = all ?? [];
    const cur = txs.filter((t) => inRange(t, range));
    const prev = prevRange ? txs.filter((t) => inRange(t, prevRange)) : null;
    const prevCats = new Map((prev ? expensesByCategory(prev, categories) : []).map((c) => [c.id, c.total]));
    return {
      cur,
      totals: totals(cur),
      prevTotals: prev ? totals(prev) : undefined,
      cats: expensesByCategory(cur, categories),
      prevCats: prev ? prevCats : null,
      buckets: buckets(txs, chartRange(p, today, txs.reduce<string | null>((m, t) => (!m || t.date < m ? t.date : m), null)), chartStep(p), today),
      hasInvestments: txs.some((t) => t.type === 'investment'),
      fxPending: cur.filter((t) => t.fxPending).length,
    };
  }, [all, p, range?.from, range?.to, prevRange?.from, prevRange?.to, categories, today]);

  if (!all) return <main class="screen"><p class="muted">{t('common.loading')}</p></main>;

  const openTransactions = (cats: string[]) => {
    const from = range && range.from !== OPEN_START ? range.from : '';
    const f: TxFilters = { ...EMPTY_FILTERS, cats, types: ['expense'], period: range ? 'custom' : 'all', from, to: range?.to ?? '' };
    saveFilters(f);
    navigate('/');
  };
  const pickMonth = (m: string) => setP({ ...p, kind: 'month', month: m, year: Number(m.slice(0, 4)) });
  const periodLabel = () => {
    if (p.kind === 'year') return String(p.year);
    const [y, m] = p.month.split('-').map(Number);
    const s = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1));
    return s.charAt(0).toLocaleUpperCase() + s.slice(1);
  };

  return (
    <main class="screen analysis">
      <header class="screen-head"><h1>{t('nav.analysis')}</h1></header>

      <div class="fchips an-periods" role="group" aria-label={t('tx.fPeriod')}>
        {PERIOD_KINDS.map((k) => (
          <button key={k} type="button" class={'fchip' + (p.kind === k ? ' on' : '')} aria-pressed={p.kind === k} onClick={() => setP({ ...p, kind: k })}>
            {t(`an.kind.${k}` as Key)}
          </button>
        ))}
      </div>
      {p.kind !== 'custom' ? (
        <div class="an-step">
          <button class="icon-btn" aria-label={t('an.prev')} onClick={() => setP(stepPeriod(p, -1))}>◀</button>
          <strong>{periodLabel()}</strong>
          <button class="icon-btn" aria-label={t('an.next')} disabled={!canStepForward(p, today)} onClick={() => setP(stepPeriod(p, 1))}>▶</button>
        </div>
      ) : (
        <div class="fdates">
          <label>
            {t('tx.periodFrom')}
            <input type="date" value={p.from} max={p.to || undefined} onInput={(e) => setP({ ...p, from: e.currentTarget.value })} />
          </label>
          <label>
            {t('tx.periodTo')}
            <input type="date" value={p.to} min={p.from || undefined} onInput={(e) => setP({ ...p, to: e.currentTarget.value })} />
          </label>
        </div>
      )}
      {prevRange && <p class="muted small-text">{t('an.prevHint', { from: day(prevRange.from), to: day(prevRange.to) })}</p>}

      {all.length === 0 ? (
        <div class="empty"><p class="big">📊</p><p>{t('an.emptyAll')}</p></div>
      ) : (
        <>
          {data.fxPending > 0 && <p class="muted small-text">⏳ {tn('an.fxPending', data.fxPending)}</p>}

          <Kpis cur={data.totals} prev={data.prevTotals} money={money} lang={lang} />

          <section class="card">
            <h2>{t('an.byCategory')}</h2>
            {data.cats.length === 0 ? (
              <p class="muted">{t('an.empty')}</p>
            ) : (
              <ul class="an-cats">
                {data.cats.map((c) => {
                  const key = c.id ?? NONE;
                  const cat = c.id ? catById.get(c.id) : undefined;
                  const max = Math.max(data.cats[0].total, 0.01);
                  const isOpen = open === key;
                  return (
                    <li key={key}>
                      <button class="an-cat" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : key)}>
                        <span class="an-cat-name">{cat ? `${cat.icon} ${cat.name}` : t('common.noCategory')}</span>
                        <span class="an-cat-amt">{money(c.total)}</span>
                        <span class="an-bar"><span style={{ width: `${Math.max(0, (c.total / max) * 100)}%`, background: cat?.color || 'var(--muted)' }} /></span>
                        <span class="muted small-text">
                          {data.totals.expense > 0 ? `${Math.round((c.total / data.totals.expense) * 100)}%` : ''}{' '}
                          {data.prevCats && <Delta cur={c.total} prev={data.prevCats.get(c.id) ?? 0} upIsGood={false} />}
                        </span>
                      </button>
                      {isOpen && (
                        <div class="an-sub">
                          {c.children.map((s) => (
                            <button key={s.id} class="an-sub-row" onClick={() => openTransactions([s.id])}>
                              <span>{s.id === c.id ? t('an.direct', { name: cat?.name ?? '' }) : subName(catById, s.id)}</span>
                              <span>{money(s.total)}</span>
                            </button>
                          ))}
                          <button class="btn small" onClick={() => openTransactions([key])}>{t('an.seeTx')} →</button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section class="card">
            <h2>{t('an.evolution')}</h2>
            <div class="fchips" role="group" aria-label={t('an.evolution')}>
              {VIEWS.map((v) => (
                <button key={v} type="button" class={'fchip' + (view === v ? ' on' : '')} aria-pressed={view === v} onClick={() => setView(v)}>
                  {t(`an.view.${v}` as Key)}
                </button>
              ))}
              {p.kind === 'custom' && <span class="an-sep" aria-hidden="true" />}
              {p.kind === 'custom' &&
                STEPS.map((s) => (
                  <button key={s} type="button" class={'fchip' + (p.step === s ? ' on' : '')} aria-pressed={p.step === s} onClick={() => setP({ ...p, step: s })}>
                    {t(`an.step.${s}` as Key)}
                  </button>
                ))}
            </div>
            {view === 'bars' ? (
              <>
                <div class="fchips" role="group" aria-label={t('an.evolution')}>
                  {SERIES.filter((s) => s !== 'invested' || data.hasInvestments).map((s) => (
                    <button key={s} type="button" class={'fchip' + (series === s ? ' on' : '')} aria-pressed={series === s} onClick={() => setSeries(s)}>
                      {t(`an.${s}` as Key)}
                    </button>
                  ))}
                </div>
                <BarChart buckets={data.buckets} step={chartStep(p)} series={series} money={money} lang={lang} onPickMonth={pickMonth} />
              </>
            ) : (
              <LineChart buckets={data.buckets} step={chartStep(p)} totals={data.totals} money={money} lang={lang} />
            )}
          </section>

          {data.hasInvestments && (
            <section class="card">
              <h2>{t('an.investments')}</h2>
              <p class="an-big">
                {money(data.totals.invested)} <Delta cur={data.totals.invested} prev={data.prevTotals?.invested} upIsGood />
              </p>
              <p class="muted small-text">
                {t('an.contributed', { amount: money(data.totals.contributed) })} · {t('an.withdrawn', { amount: money(data.totals.withdrawn) })}
              </p>
            </section>
          )}
        </>
      )}
    </main>
  );
}

function subName(byId: Map<string, Category>, id: string): string {
  const c = byId.get(id);
  return c ? `${c.icon} ${c.name}` : '—';
}

/** Os três números grandes: arredondados para caber numa linha. Um toque mostra o valor exato; outro toque volta. */
function Kpis(props: { cur: Totals; prev: Totals | undefined; money: (n: number) => string; lang: string }) {
  const { cur, prev, money, lang } = props;
  const [exact, setExact] = useState(false);
  const item = (key: Series, upIsGood: boolean) => (
    <button type="button" class="kpi" aria-pressed={exact} aria-label={`${t(`an.${key}` as Key)}: ${money(cur[key])}`} onClick={() => setExact(!exact)}>
      <span class="muted small-text">{t(`an.${key}` as Key)}</span>
      <strong class={key === 'balance' && cur.balance < 0 ? 'neg' : ''}>{exact ? money(cur[key]) : formatMoney(cur[key], 'EUR', lang, true)}</strong>
      <Delta cur={cur[key]} prev={prev?.[key]} upIsGood={upIsGood} />
    </button>
  );
  return (
    <section class="an-kpis">
      {item('expense', false)}
      {item('income', true)}
      {item('balance', true)}
    </section>
  );
}

/** Rótulo curto de um ponto ("mar" ou "27") e título completo ("mar 2026" ou "27 dez"). */
function bucketLabel(b: Bucket, step: Step, lang: string, full = false): string {
  const [y, m, d] = b.key.split('-').map(Number);
  if (step === 'day') {
    return full ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d)).replace('.', '') : String(d);
  }
  const s = new Intl.DateTimeFormat(lang, { month: 'short' }).format(new Date(y, m - 1, 1)).replace('.', '');
  return full ? `${s} ${y}` : s;
}
/** Com muitos pontos, mostra só alguns rótulos (cerca de 8). */
const labelEvery = (n: number) => Math.max(1, Math.ceil(n / 8));

function BarChart(props: {
  buckets: Bucket[];
  step: Step;
  series: Series;
  money: (n: number) => string;
  lang: string;
  onPickMonth: (month: string) => void;
}) {
  const { buckets: bs, step } = props;
  const values = bs.map((b) => b[props.series]);
  const max = Math.max(...values.map(Math.abs), 0.01);
  const past = bs.filter((b) => !b.future).map((b) => b[props.series]).filter((v) => v !== 0);
  const avg = past.length ? past.reduce((s, v) => s + v, 0) / past.length : 0;
  const every = labelEvery(bs.length);
  return (
    <>
      <div class={'an-chart' + (bs.length > 16 ? ' dense' : '')}>
        {bs.map((b, i) => {
          const v = values[i];
          const pick = step === 'month' ? () => props.onPickMonth(b.key) : undefined;
          return (
            <button key={b.key} type="button" class={'an-col' + (b.future ? ' future' : '')} aria-label={`${bucketLabel(b, step, props.lang, true)}: ${props.money(v)}`} disabled={!pick} onClick={pick}>
              <span class="an-col-bar"><span class={v < 0 ? 'neg' : ''} style={{ height: `${(Math.abs(v) / max) * 100}%` }} /></span>
              <span class="an-col-label">{i % every === 0 ? bucketLabel(b, step, props.lang) : ''}</span>
            </button>
          );
        })}
      </div>
      {past.length > 0 && <p class="small-text">{t(step === 'month' ? 'an.avg' : 'an.avgDay', { amount: props.money(avg) })}</p>}
      {step === 'month' && <p class="muted small-text">{t('an.evoHint')}</p>}
    </>
  );
}

const LINES: { key: 'income' | 'expense' | 'balance'; color: string }[] = [
  { key: 'income', color: 'var(--success)' },
  { key: 'expense', color: 'var(--danger)' },
  { key: 'balance', color: 'var(--primary)' },
];
const W = 300;
const H = 150;

/** Receitas, despesas e poupança. Em dias, as linhas são acumuladas desde o início. Um toque mostra os valores desse ponto. */
function LineChart(props: { buckets: Bucket[]; step: Step; totals: Totals; money: (n: number) => string; lang: string }) {
  const { buckets: bs, step } = props;
  const [sel, setSel] = useState<number | null>(null);
  const shown = bs.filter((b) => !b.future);
  const acc = step === 'day';
  const lines = LINES.map((l) => {
    const raw = shown.map((b) => b[l.key]);
    return { ...l, vals: acc ? cumulative(raw) : raw };
  });
  const flat = lines.flatMap((l) => l.vals);
  const hi = Math.max(...flat, 0);
  const lo = Math.min(...flat, 0);
  const span = hi - lo || 1;
  const n = bs.length;
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * W : W / 2);
  const y = (v: number) => H - ((v - lo) / span) * H;
  const s = sel !== null && sel < shown.length ? sel : null;
  const pick = (e: MouseEvent) => {
    if (!shown.length) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
    setSel(Math.min(Math.max(i, 0), shown.length - 1));
  };
  return (
    <>
      <div class="an-lines" onClick={pick}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          <line class="zero" x1="0" x2={W} y1={y(0)} y2={y(0)} />
          {lines.map((l) => (
            <polyline key={l.key} points={l.vals.map((v, i) => `${x(i)},${y(v)}`).join(' ')} stroke={l.color} />
          ))}
          {s !== null && <line class="sel" x1={x(s)} x2={x(s)} y1="0" y2={H} />}
        </svg>
      </div>
      {n > 0 && (
        <div class="an-axis muted small-text">
          <span>{bucketLabel(bs[0], step, props.lang, true)}</span>
          <span>{bucketLabel(bs[n - 1], step, props.lang, true)}</span>
        </div>
      )}
      <p class="an-legend small-text">
        {lines.map((l) => (
          <span key={l.key}>
            <i style={{ background: l.color }} />
            {t(`an.${l.key}` as Key)} {props.money(s !== null ? l.vals[s] : props.totals[l.key])}
          </span>
        ))}
      </p>
      <p class="muted small-text">{s !== null ? bucketLabel(shown[s], step, props.lang, true) : t(acc ? 'an.linesHintDay' : 'an.linesHint')}</p>
    </>
  );
}
