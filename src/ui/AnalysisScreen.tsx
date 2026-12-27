/**
 * Módulo 2: Análise. Só lê dados (através do repositório) e mostra totais, categorias, evolução e
 * investimentos do período escolhido, comparados com o período anterior. As contas estão em src/domain/analysis.ts.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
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
            {view === 'bars' && (
              <div class="fchips" role="group" aria-label={t('an.evolution')}>
                {SERIES.filter((s) => s !== 'invested' || data.hasInvestments).map((s) => (
                  <button key={s} type="button" class={'fchip' + (series === s ? ' on' : '')} aria-pressed={series === s} onClick={() => setSeries(s)}>
                    {t(`an.${s}` as Key)}
                  </button>
                ))}
              </div>
            )}
            <Evolution buckets={data.buckets} step={chartStep(p)} view={view} series={series} money={money} lang={lang} onPickMonth={pickMonth} />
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

/* ───────────── Evolução (gráficos com o uPlot) ───────────── */

/** Rótulo curto de um ponto ("mar" ou "27") e completo ("mar 2026" ou "27 dez"). */
function bucketLabel(b: Bucket, step: Step, lang: string, full = false): string {
  const [y, m, d] = b.key.split('-').map(Number);
  if (step === 'day') {
    return full ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' }).format(new Date(y, m - 1, d)).replace('.', '') : String(d);
  }
  const s = new Intl.DateTimeFormat(lang, { month: 'short' }).format(new Date(y, m - 1, 1)).replace('.', '');
  return full ? `${s} ${y}` : s;
}

/** Cores do tema (claro ou escuro), lidas das variáveis CSS: o gráfico desenha num canvas. */
const cssVar = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#64748b';

type LineKey = 'income' | 'expense' | 'balance';
const LINES: { key: LineKey; color: string }[] = [
  { key: 'income', color: '--success' },
  { key: 'expense', color: '--danger' },
  { key: 'balance', color: '--primary' },
];
const SERIES_COLOR: Record<Series, string> = { expense: '--danger', income: '--success', balance: '--primary', invested: '--primary' };

interface ChartSeries {
  key: string;
  label: string;
  color: string;
  /** null = depois de hoje (sem dados). */
  values: (number | null)[];
}

/**
 * Barras (uma série) ou linhas (receitas, despesas e poupança; em dias, acumuladas desde o início do período).
 * Tocar no gráfico mostra, por cima dele, os valores desse dia ou mês.
 */
function Evolution(props: {
  buckets: Bucket[];
  step: Step;
  view: View;
  series: Series;
  money: (n: number) => string;
  lang: string;
  onPickMonth: (month: string) => void;
}) {
  const { buckets: bs, step, view, lang } = props;
  const [sel, setSel] = useState<number | null>(null);
  const labels = useMemo(() => bs.map((b) => bucketLabel(b, step, lang)), [bs, step, lang]);
  const lines = useMemo<ChartSeries[]>(() => {
    const keys = view === 'bars' ? [{ key: props.series, color: SERIES_COLOR[props.series] }] : LINES;
    return keys.map((l) => {
      const raw = bs.map((b) => b[l.key]);
      const vals = view === 'lines' && step === 'day' ? cumulative(raw) : raw;
      return { key: l.key, label: t(`an.${l.key}` as Key), color: cssVar(l.color), values: vals.map((v, i) => (bs[i].future ? null : v)) };
    });
  }, [bs, step, view, props.series]);
  useEffect(() => setSel(null), [bs, view]);
  const s = sel !== null && sel < bs.length ? sel : null;
  return (
    <>
      <div class="an-tip small-text" aria-live="polite">
        {s === null ? (
          <span class="muted">{t(view === 'lines' && step === 'day' ? 'an.chartHintDay' : 'an.chartHint')}</span>
        ) : (
          <>
            <strong>{bucketLabel(bs[s], step, lang, true)}</strong>
            {lines.map((l) => {
              const v = l.values[s];
              return (
                <span key={l.key}>
                  <i style={{ background: l.color }} />
                  {l.label} {v === null ? '—' : props.money(v)}
                </span>
              );
            })}
            {step === 'month' && <button class="btn small" onClick={() => props.onPickMonth(bs[s].key)}>{t('an.openMonth')} →</button>}
          </>
        )}
      </div>
      <Chart labels={labels} series={lines} bars={view === 'bars'} short={(n) => formatMoney(n, 'EUR', lang, true)} onPick={setSel} />
    </>
  );
}

const CHART_H = 220;

/** Desenha o gráfico com o uPlot (eixos com valores, grelha e cursor ao tocar). */
function Chart(props: { labels: string[]; series: ChartSeries[]; bars: boolean; short: (n: number) => string; onPick: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { labels, series, bars } = props;
    const muted = cssVar('--muted');
    const font = '12px system-ui, -apple-system, sans-serif';
    const opts: uPlot.Options = {
      width: el.clientWidth || 300,
      height: CHART_H,
      legend: { show: false },
      cursor: { drag: { x: false, y: false }, points: { size: 9 } },
      scales: {
        x: { time: false, range: (_u, min, max) => (bars ? [min - 0.5, max + 0.5] : [min, max]) },
        y: { range: (_u, min, max) => uPlot.rangeNum(Math.min(0, min ?? 0), Math.max(0, max ?? 0), 0.1, true) },
      },
      axes: [
        {
          stroke: muted, font, space: 36, grid: { show: false }, ticks: { show: false },
          incrs: [1, 2, 3, 5, 7, 10, 14, 15, 30, 60, 90, 180, 365],
          values: (_u, splits) => splits.map((i) => latest.current.labels[i] ?? ''),
        },
        {
          stroke: muted, font, size: 64, grid: { stroke: cssVar('--border'), width: 1 }, ticks: { show: false },
          values: (_u, splits) => splits.map((v) => latest.current.short(v)),
        },
      ],
      series: [
        {},
        ...series.map(
          (s): uPlot.Series =>
            bars
              ? { label: s.label, stroke: s.color, fill: s.color, width: 0, fillTo: 0, points: { show: false }, paths: uPlot.paths.bars!({ size: [0.7, 48] }) }
              : { label: s.label, stroke: s.color, width: 3, points: { show: false } },
        ),
      ],
      hooks: {
        setCursor: [
          (u) => {
            if (u.cursor.idx != null) latest.current.onPick(u.cursor.idx);
          },
        ],
      },
    };
    const data = [labels.map((_, i) => i), ...series.map((s) => s.values)] as uPlot.AlignedData;
    const u = new uPlot(opts, data, el);
    const ro = new ResizeObserver(() => u.setSize({ width: el.clientWidth, height: CHART_H }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      u.destroy();
    };
  }, [props.labels, props.series, props.bars]);
  return <div ref={ref} class="an-uplot" />;
}
