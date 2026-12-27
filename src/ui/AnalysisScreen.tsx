/**
 * Módulo 2: Análise. Só lê dados (através do repositório) e mostra totais, categorias, evolução e
 * investimentos do período escolhido, comparados com o período anterior. As contas estão em src/domain/analysis.ts.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getLanguage, t, tn, type Key } from '../i18n';
import type { BalanceCheck, Category, FxRate, Transaction } from '../data/types';
import { listBalanceChecks, listCachedFx, listTransactions } from '../data/repository';
import {
  bucketEnd, buckets, canStepForward, change, chartRange, chartStep, cumulative, defaultPeriod, effectiveRange, expensesByCategory, inRange,
  OPEN_START, PERIOD_KINDS, periodBounds, previousRange, STEPS, stepPeriod, totals, type AnalysisPeriod, type Bucket, type Step, type Totals,
} from '../domain/analysis';
import { netWorthSeries, type NetWorth } from '../domain/balance';
import { todayIso } from '../domain/clock';
import { eurConverter } from '../domain/fx';
import { formatMoney } from '../domain/money';
import { BarChart, LineChart, lastIndex, type ChartLine } from './AnalysisCharts';
import { navigate, useApp } from './store';
import { EMPTY_FILTERS, NONE, saveFilters, type TxFilters } from './txFilters';

type Series = 'expense' | 'income' | 'balance' | 'invested';
const SERIES: Series[] = ['expense', 'income', 'balance', 'invested'];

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
  const { categories, accounts, dataVersion } = useApp();
  const [all, setAll] = useState<Transaction[] | null>(null);
  const [checks, setChecks] = useState<BalanceCheck[]>([]);
  const [fx, setFx] = useState<FxRate[]>([]);
  const [p, setP] = useState<AnalysisPeriod>(loadPeriod);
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
    listBalanceChecks().then(setChecks);
    listCachedFx().then(setFx);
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
  const step = chartStep(p);
  const netWorth = useMemo(
    () =>
      accounts.length
        ? netWorthSeries(data.buckets.map((b) => (b.future ? null : bucketEnd(b, step))), accounts, checks, all ?? [], eurConverter(fx))
        : null,
    [data.buckets, step, accounts, checks, all, fx],
  );

  if (!all) return <main class="screen"><p class="muted">{t('common.loading')}</p></main>;

  const openTransactions = (cats: string[]) => {
    const from = range && range.from !== OPEN_START ? range.from : '';
    const f: TxFilters = { ...EMPTY_FILTERS, cats, types: ['expense'], period: range ? 'custom' : 'all', from, to: range?.to ?? '' };
    saveFilters(f);
    navigate('/');
  };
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

          <Evolution
            buckets={data.buckets}
            step={step}
            netWorth={netWorth}
            hasInvestments={data.hasInvestments}
            money={money}
            lang={lang}
            controls={
              p.kind === 'custom' && (
                <div class="fchips an-steps" role="group" aria-label={t('an.pickStep')}>
                  {STEPS.map((s) => (
                    <button key={s} type="button" class={'fchip' + (p.step === s ? ' on' : '')} aria-pressed={p.step === s} onClick={() => setP({ ...p, step: s })}>
                      {t(`an.step.${s}` as Key)}
                    </button>
                  ))}
                </div>
              )
            }
          />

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

/* ───────────── Evolução: barras e linhas ───────────── */

type LabelFmt = 'short' | 'mid' | 'long';

/** Data de um ponto: "27" / "mar" (eixo), "27 dez" / "mar 2026" (pontas), "27 de dezembro de 2026" / "Março de 2026". */
function pointLabel(key: string, step: Step, lang: string, f: LabelFmt): string {
  const [y, m, d] = key.split('-').map(Number);
  const date = new Date(y, m - 1, step === 'day' ? d : 1);
  const opts: Record<LabelFmt, Intl.DateTimeFormatOptions> =
    step === 'day'
      ? { short: { day: 'numeric' }, mid: { day: 'numeric', month: 'short' }, long: { day: 'numeric', month: 'long', year: 'numeric' } }
      : { short: { month: 'short' }, mid: { month: 'short', year: 'numeric' }, long: { month: 'long', year: 'numeric' } };
  const s = new Intl.DateTimeFormat(lang, opts[f]).format(date).replace('.', '');
  return f === 'long' ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s;
}

/** Montante grande, com os cêntimos mais pequenos ("2 554" + ",00 €"). */
function BigMoney(props: { value: number; lang: string }) {
  let parts: Intl.NumberFormatPart[];
  try {
    parts = new Intl.NumberFormat(props.lang, { style: 'currency', currency: 'EUR' }).formatToParts(props.value);
  } catch {
    return <>{formatMoney(props.value, 'EUR', props.lang)}</>;
  }
  const join = (ps: Intl.NumberFormatPart[]) => ps.map((x) => x.value).join('');
  const cut = parts.findIndex((x) => x.type === 'decimal');
  return cut < 0 ? <>{join(parts)}</> : <>{join(parts.slice(0, cut))}<small>{join(parts.slice(cut))}</small></>;
}

type ChartMode = Series | 'trio' | 'networth';
const isBarMode = (m: ChartMode): m is Series => m !== 'trio' && m !== 'networth';
/** Linhas de receitas, despesas e poupança: cores para daltonismo e traços diferentes (não dependem só da cor). */
const TRIO: { key: 'income' | 'expense' | 'balance'; cls: string }[] = [
  { key: 'income', cls: 'ln-income' },
  { key: 'expense', cls: 'ln-expense' },
  { key: 'balance', cls: 'ln-balance' },
];

/**
 * Cartão da evolução: escolhe-se o gráfico no ▾ (barras de despesas, receitas, poupança ou investido; linhas de
 * receitas, despesas e poupança; património). O número grande mostra o ponto escolhido. Nas barras a escolha fica
 * ao largar o dedo; nas linhas volta a hoje.
 */
function Evolution(props: {
  buckets: Bucket[];
  step: Step;
  netWorth: NetWorth | null;
  hasInvestments: boolean;
  money: (n: number) => string;
  lang: string;
  controls: ComponentChildren;
}) {
  const { buckets: bs, step, lang, money, netWorth } = props;
  const [mode, setMode] = useState<ChartMode>('expense');
  const [sel, setSel] = useState<number | null>(null);
  const [active, setActive] = useState(false);
  useEffect(() => {
    setSel(null);
    setActive(false);
  }, [bs, mode]);

  const bars = isBarMode(mode);
  const last = lastIndex(bs.map((b) => (b.future ? null : 0)));
  const idx = Math.max(0, Math.min(sel ?? last, last));
  const label = (i: number, f: LabelFmt) => pointLabel(bs[i].key, step, lang, f);
  const ends: [string, string] = bs.length ? [label(0, 'mid'), label(bs.length - 1, 'mid')] : ['', ''];
  const unit = t(`an.unit.${step}` as Key);
  const short = (n: number) => formatMoney(n, 'EUR', lang, true);
  const plain = (n: number) =>
    new Intl.NumberFormat(lang, Math.abs(n) < 10_000 ? { maximumFractionDigits: 0, useGrouping: false } : { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  const onScrub = (i: number | null) => {
    if (i !== null) {
      setActive(true);
      setSel(i);
      return;
    }
    setActive(false);
    if (!bars) setSel(null);
  };
  const noNetWorth = mode === 'networth' && (!netWorth || lastIndex(netWorth.values) < 0);

  let big: number | null = null;
  let caption = '';
  let hint = '';
  let chart: ComponentChildren = null;
  if (last < 0) chart = <p class="muted">{t('an.empty')}</p>;
  else if (isBarMode(mode)) {
    const m = mode;
    const points = bs.map((b, i) => ({ label: label(i, 'short'), value: b.future ? null : b[m] }));
    big = points[idx].value;
    caption = label(idx, 'long');
    hint = t('an.hintBars', { unit });
    chart = <BarChart points={points} sel={idx} short={short} plain={plain} onScrub={onScrub} />;
  } else if (mode === 'trio') {
    const lines: ChartLine[] = TRIO.map((l) => {
      const raw = bs.map((b) => b[l.key]);
      const vals = step === 'day' ? cumulative(raw) : raw;
      return { key: l.key, cls: l.cls, label: t(`an.${l.key}` as Key), values: vals.map((v, i) => (bs[i].future ? null : v)) };
    });
    big = lines[2].values[idx];
    caption = t(step === 'day' ? 'an.trioUntil' : 'an.trioIn', { date: label(idx, 'long') });
    hint = step === 'day' ? t('an.hintTrioDay') : t('an.hintLines', { unit });
    chart = <LineChart lines={lines} sel={idx} active={active} legend ends={ends} short={short} onScrub={onScrub} />;
  } else if (netWorth && !noNetWorth) {
    const v = netWorth.values;
    big = v[idx];
    const diff = (v[idx] ?? 0) - (v[0] ?? 0);
    caption = `${t('an.nwChange', { amount: (diff > 0 ? '+' : '') + money(diff), date: label(0, 'mid') })} · ${label(idx, 'long')}`;
    hint = t('an.nwHint', { unit });
    chart = <LineChart lines={[{ key: 'nw', cls: 'ln-nw', label: t('an.networth'), values: v }]} sel={idx} active={active} area ends={ends} short={short} onScrub={onScrub} />;
  }

  return (
    <section class="card">
      <div class="an-head">
        <label class="an-pick">
          <select aria-label={t('an.pickChart')} value={mode} onChange={(e) => setMode(e.currentTarget.value as ChartMode)}>
            <optgroup label={t('an.groupBars')}>
              {SERIES.filter((s) => s !== 'invested' || props.hasInvestments).map((s) => (
                <option key={s} value={s}>{t(`an.${s}` as Key)}</option>
              ))}
            </optgroup>
            <optgroup label={t('an.groupLines')}>
              <option value="trio">{t('an.trio')}</option>
              {netWorth && <option value="networth">{t('an.networth')}</option>}
            </optgroup>
          </select>
        </label>
        {props.controls}
      </div>
      {big !== null && <p class="an-bignum"><BigMoney value={big} lang={lang} /></p>}
      {caption && <p class="an-caption muted small-text">{caption}</p>}
      {noNetWorth ? (
        <div class="an-nw-none">
          <p class="muted">{t('an.nwNone')}</p>
          <button class="btn small" onClick={() => navigate('/accounts')}>{t('an.nwCheck')} →</button>
        </div>
      ) : (
        chart
      )}
      {hint && <p class="muted small-text">{hint}</p>}
      {mode === 'networth' && !noNetWorth && netWorth && netWorth.missing.length > 0 && (
        <p class="small-text">
          ⚠️ {t('an.nwMissing', { names: netWorth.missing.map((a) => a.name).join(', ') })}{' '}
          <button class="link-btn" onClick={() => navigate('/accounts')}>{t('an.nwCheck')}</button>
        </p>
      )}
    </section>
  );
}
