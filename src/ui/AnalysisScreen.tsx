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
  bucketEnd, buckets, type DateRange, canStepForward, change, chartRange, chartStep, cumulative, defaultPeriod, effectiveRange, expensesByCategory, inRange,
  OPEN_START, PERIOD_KINDS, periodBounds, previousRange, STEPS, stepPeriod, totals, type AnalysisPeriod, type Bucket, type Step, type Totals,
} from '../domain/analysis';
import { netWorthSeries, type NetWorth } from '../domain/balance';
import { todayIso } from '../domain/clock';
import { eurConverter } from '../domain/fx';
import { goalsOf, goalStatus, habits, suggestGoal, type GoalStatus } from '../domain/goal';
import { formatMoney, parseAmount, round2 } from '../domain/money';
import { BarChart, firstIndex, LineChart, lastIndex, type ChartLine } from './AnalysisCharts';
import { PeriodPicker, shortDate, type PickKind } from './PeriodPicker';
import { Sheet } from './Sheet';
import { changeSettings, navigate, useApp } from './store';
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
  const { categories, accounts, dataVersion, settings } = useApp();
  const [all, setAll] = useState<Transaction[] | null>(null);
  const [checks, setChecks] = useState<BalanceCheck[]>([]);
  const [fx, setFx] = useState<FxRate[]>([]);
  const [p, setP] = useState<AnalysisPeriod>(loadPeriod);
  const [open, setOpen] = useState<string | null>(null);
  const [goalSheet, setGoalSheet] = useState(false);
  const [picker, setPicker] = useState<PickKind | null>(null);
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

  const firstDate = useMemo(() => (all ?? []).reduce<string | null>((m, t) => (!m || t.date < m ? t.date : m), null), [all]);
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
      buckets: buckets(txs, chartRange(p, today, firstDate), chartStep(p), today),
      hasInvestments: txs.some((t) => t.type === 'investment'),
      fxPending: cur.filter((t) => t.fxPending).length,
    };
  }, [all, firstDate, p, range?.from, range?.to, prevRange?.from, prevRange?.to, categories, today]);
  const step = chartStep(p);
  // Meta: uma por ano; aparece com Ano ou Mês, quando está ligada (🎯).
  const goals = goalsOf(settings);
  const goalOn = !!settings?.savingsGoalOn;
  const goalKind = p.kind === 'year' || p.kind === 'month' ? p.kind : null;
  const goalYear = p.kind === 'year' ? p.year : p.kind === 'month' ? Number(p.month.slice(0, 4)) : Number(today.slice(0, 4));
  const goal = goals[String(goalYear)] ?? null;
  const normal = useMemo(() => habits(all ?? [], categories, (range?.to ?? today).slice(0, 7)), [all, categories, range?.to, today]);
  const goalNow = useMemo(
    () =>
      goalOn && goal && goalKind
        ? goalStatus({ annual: goal, kind: goalKind, bounds: periodBounds(p) as DateRange, today, txs: all ?? [], categories, habits: normal })
        : null,
    [goalOn, goal, goalKind, p, today, all, categories, normal],
  );
  const toggleGoal = () => (Object.keys(goals).length ? void changeSettings({ savingsGoalOn: !goalOn }) : setGoalSheet(true));
  const netWorth = useMemo(
    () =>
      accounts.length
        ? netWorthSeries(data.buckets.map((b) => (b.future ? null : bucketEnd(b, step))), accounts, checks, all ?? [], eurConverter(fx))
        : null,
    [data.buckets, step, accounts, checks, all, fx],
  );

  if (!all) return <main class="screen"><p class="muted">{t('common.loading')}</p></main>;
  const ctx: ChartCtx = { buckets: data.buckets, step, money, lang };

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

      <div class="an-seg" role="group" aria-label={t('tx.fPeriod')}>
        {PERIOD_KINDS.map((k) => (
          <button key={k} type="button" class={p.kind === k ? 'on' : ''} aria-pressed={p.kind === k} onClick={() => (k === 'all' ? setP({ ...p, kind: 'all' }) : setPicker(k))}>
            {t(`an.kind.${k}` as Key)}
          </button>
        ))}
      </div>
      <div class="an-step">
        {(p.kind === 'year' || p.kind === 'month') && (
          <button class="icon-btn" aria-label={t('an.prev')} onClick={() => setP(stepPeriod(p, -1))}>◀</button>
        )}
        {p.kind === 'all' ? (
          <strong class="an-step-lbl">{t('an.allLabel')}</strong>
        ) : (
          <button type="button" class="an-step-lbl" onClick={() => setPicker(p.kind as PickKind)}>
            {p.kind === 'custom' ? (p.from && p.to ? `📅 ${shortDate(p.from, lang)} – ${shortDate(p.to, lang)}` : `📅 ${t('an.pickDates')}`) : periodLabel()}
          </button>
        )}
        {(p.kind === 'year' || p.kind === 'month') && (
          <button class="icon-btn" aria-label={t('an.next')} disabled={!canStepForward(p, today)} onClick={() => setP(stepPeriod(p, 1))}>▶</button>
        )}
      </div>
      {p.kind === 'custom' && (
        <div class="fchips an-steps" role="group" aria-label={t('an.pickStep')}>
          {STEPS.map((s) => (
            <button key={s} type="button" class={'fchip' + (p.step === s ? ' on' : '')} aria-pressed={p.step === s} onClick={() => setP({ ...p, step: s })}>
              {t(`an.step.${s}` as Key)}
            </button>
          ))}
        </div>
      )}
      {prevRange && <p class="muted small-text">{t('an.prevHint', { from: day(prevRange.from), to: day(prevRange.to) })}</p>}

      {all.length === 0 ? (
        <div class="empty"><p class="big">📊</p><p>{t('an.emptyAll')}</p></div>
      ) : (
        <>
          {data.fxPending > 0 && <p class="muted small-text">⏳ {tn('an.fxPending', data.fxPending)}</p>}

          <Kpis cur={data.totals} prev={data.prevTotals} money={money} lang={lang} />
          <GoalBox
            on={goalOn}
            goal={goal}
            year={goalYear}
            periodOk={!!goalKind}
            status={goalNow}
            period={goalKind ? periodLabel() : ''}
            median={normal.saving}
            months={normal.months}
            catById={catById}
            money={money}
            onToggle={toggleGoal}
            onEdit={() => setGoalSheet(true)}
          />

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

          <BarsCard {...ctx} hasInvestments={data.hasInvestments} />
          <TrioCard {...ctx} goal={goalNow && goal ? round2(goal / 12) : null} />
          {netWorth && <NetWorthCard {...ctx} netWorth={netWorth} />}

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
      {goalSheet && (
        <GoalSheet
          goals={goals}
          year={goalYear}
          firstYear={Number((firstDate ?? today).slice(0, 4))}
          lastYear={Number(today.slice(0, 4)) + 1}
          suggestion={suggestGoal(normal)}
          median={normal.saving}
          money={money}
          onClose={() => setGoalSheet(false)}
        />
      )}
      {picker && (
        <PeriodPicker
          kind={picker}
          year={p.year}
          month={p.month}
          from={p.from}
          to={p.to}
          today={today}
          firstYear={Number((firstDate ?? today).slice(0, 4))}
          lang={lang}
          onYear={(year) => { setP({ ...p, kind: 'year', year }); setPicker(null); }}
          onMonth={(month) => { setP({ ...p, kind: 'month', month, year: Number(month.slice(0, 4)) }); setPicker(null); }}
          onDates={(from, to) => { setP({ ...p, kind: 'custom', from, to }); setPicker(null); }}
          onClose={() => setPicker(null)}
        />
      )}
    </main>
  );
}

/* ───────────── Meta de poupança ───────────── */

/**
 * Meta de poupança: uma linha com o interruptor 🎯 e, quando está ligada, o progresso, a previsão,
 * o sinal e o que mais te afasta da meta (só com Ano ou Mês, e se houver meta para esse ano).
 */
function GoalBox(props: {
  on: boolean;
  goal: number | null;
  year: number;
  periodOk: boolean;
  status: GoalStatus | null;
  period: string;
  median: number | null;
  months: number;
  catById: Map<string, Category>;
  money: (n: number) => string;
  onToggle: () => void;
  onEdit: () => void;
}) {
  const { money } = props;
  const sub = props.goal !== null ? t('an.goalInYear', { amount: money(props.goal), year: props.year }) : t('an.goalNone', { year: props.year });
  return (
    <section class="card an-goal">
      <div class="an-goal-row">
        <span aria-hidden="true">🎯</span>
        <span class="an-goal-title">
          {t('an.goalTitle')}
          <small class="muted">{sub} · {t(props.on ? 'an.goalOnState' : 'an.goalOffState')}</small>
        </span>
        <button type="button" class={'an-switch' + (props.on ? ' on' : '')} role="switch" aria-checked={props.on} aria-label={t('an.goalToggle')} onClick={props.onToggle} />
      </div>
      {props.on && !props.periodOk && <p class="muted small-text">{t('an.goalOnlyPeriods')}</p>}
      {props.on && props.periodOk && props.goal === null && (
        <button class="btn small" onClick={props.onEdit}>{t('an.goalSet', { year: props.year })}</button>
      )}
      {props.on && props.status && <GoalDetail {...props} status={props.status} />}
    </section>
  );
}

function GoalDetail(props: { status: GoalStatus; period: string; median: number | null; months: number; catById: Map<string, Category>; money: (n: number) => string; onEdit: () => void }) {
  const { status: s, money } = props;
  const pct = (v: number) => `${Math.max(0, Math.min(100, s.target > 0 ? (v / s.target) * 100 : 100))}%`;
  const missing = round2(s.target - s.saved);
  const o = s.offender;
  const cat = o?.id ? props.catById.get(o.id) : undefined;
  const name = o ? (cat ? `${cat.icon} ${cat.name}` : t('common.noCategory')) : '';
  return (
    <>
      <div class="an-goal-row">
        <span>{t('an.goalFor', { period: props.period })}: <b>{money(s.target)}</b></span>
        <button class="icon-btn" aria-label={t('an.goalEdit')} onClick={props.onEdit}>✏️</button>
      </div>
      <div class="an-goal-bar" aria-hidden="true">
        <i style={{ width: pct(s.saved) }} />
        <s style={{ left: pct(s.forecast) }} />
      </div>
      <p class="an-goal-row small-text">
        <span class={'an-sig ' + s.signal}>{t(`an.sig.${s.signal}` as Key)}</span>
        <span class="muted">
          · {t('an.goalForecast', { amount: money(s.forecast) })} · {missing > 0 ? t('an.goalMissing', { amount: money(missing) }) : t('an.goalDone')}
        </span>
      </p>
      {o && (
        <p class="small-text">
          {o.pct === null
            ? t('an.goalWhyNew', { name, amount: money(o.actual) })
            : t('an.goalWhy', { name, amount: money(o.actual), normal: money(o.normal), pct: o.pct })}
        </p>
      )}
      <p class="muted small-text">
        {props.median !== null ? t('an.goalHow', { n: props.months, amount: money(props.median) }) : t('an.goalHowFew')}
      </p>
    </>
  );
}

/**
 * Definir ou mudar a meta de um ano (até ao ano seguinte ao de hoje), com uma sugestão a partir do que
 * costumas poupar. Guardar liga a meta.
 */
function GoalSheet(props: {
  goals: Record<string, number>;
  year: number;
  firstYear: number;
  lastYear: number;
  suggestion: number | null;
  median: number | null;
  money: (n: number) => string;
  onClose: () => void;
}) {
  const [year, setYear] = useState(Math.min(props.year, props.lastYear));
  const current = props.goals[String(year)] ?? null;
  const [text, setText] = useState(current ? String(current) : '');
  const [err, setErr] = useState(false);
  const pickYear = (y: number) => {
    setYear(y);
    setText(props.goals[String(y)] ? String(props.goals[String(y)]) : '');
    setErr(false);
  };
  // Grava as metas por ano (a meta única antiga deixa de ser precisa).
  const store = (goals: Record<string, number>, on: boolean) => changeSettings({ savingsGoals: goals, savingsGoal: null, savingsGoalOn: on }).then(props.onClose);
  const save = () => {
    const v = parseAmount(text);
    if (v === null || v <= 0) return setErr(true);
    void store({ ...props.goals, [String(year)]: v }, true);
  };
  const remove = () => {
    const rest = { ...props.goals };
    delete rest[String(year)];
    void store(rest, Object.keys(rest).length > 0);
  };
  return (
    <Sheet title={t('an.goalSheet')} onClose={props.onClose}>
      <div class="form">
        <div class="pk-nav">
          <button type="button" class="icon-btn" aria-label={t('an.prev')} disabled={year <= Math.min(props.firstYear, props.lastYear - 1)} onClick={() => pickYear(year - 1)}>◀</button>
          <strong>{year}</strong>
          <button type="button" class="icon-btn" aria-label={t('an.next')} disabled={year >= props.lastYear} onClick={() => pickYear(year + 1)}>▶</button>
        </div>
        <label>
          {t('an.goalInput', { year })}
          <input type="text" inputMode="decimal" value={text} onInput={(e) => { setText(e.currentTarget.value); setErr(false); }} />
        </label>
        {err && <p class="error">{t('an.goalInvalid')}</p>}
        {props.suggestion !== null && props.median !== null && (
          <button type="button" class="btn an-goal-sug" onClick={() => setText(String(props.suggestion))}>
            {t('an.goalSuggest', { amount: props.money(props.median), goal: props.money(props.suggestion) })}
          </button>
        )}
        <div class="actions">
          <button class="btn primary" onClick={save}>{t('common.save')}</button>
          {current !== null && <button class="btn" onClick={remove}>{t('an.goalRemove', { year })}</button>}
        </div>
      </div>
    </Sheet>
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

/** Linhas de receitas, despesas e poupança: cores para daltonismo e traços diferentes (não dependem só da cor). */
const TRIO: { key: 'income' | 'expense' | 'balance'; cls: string }[] = [
  { key: 'income', cls: 'ln-income' },
  { key: 'expense', cls: 'ln-expense' },
  { key: 'balance', cls: 'ln-balance' },
];

interface ChartCtx {
  buckets: Bucket[];
  step: Step;
  money: (n: number) => string;
  lang: string;
}

/**
 * Ponto escolhido com o dedo e rótulos das datas. `keep`: o ponto fica escolhido ao largar (barras);
 * senão volta ao último ponto com dados (linhas). Muda de período ou de série (`reset`): volta ao último ponto.
 */
function usePick(ctx: ChartCtx, keep: boolean, reset?: unknown) {
  const [sel, setSel] = useState<number | null>(null);
  const [active, setActive] = useState(false);
  useEffect(() => {
    setSel(null);
    setActive(false);
  }, [ctx.buckets, reset]);
  const last = lastIndex(ctx.buckets.map((b) => (b.future ? null : 0)));
  const label = (i: number, f: LabelFmt) => pointLabel(ctx.buckets[i].key, ctx.step, ctx.lang, f);
  const n = ctx.buckets.length;
  return {
    idx: Math.max(0, Math.min(sel ?? last, last)),
    last,
    active,
    label,
    ends: (n ? [label(0, 'mid'), label(n - 1, 'mid')] : ['', '']) as [string, string],
    unit: t(`an.unit.${ctx.step}` as Key),
    short: (v: number) => formatMoney(v, 'EUR', ctx.lang, true),
    onScrub: (i: number | null) => {
      setActive(i !== null);
      if (i !== null) setSel(i);
      else if (!keep) setSel(null);
    },
  };
}

/** Cartão de um gráfico: título (ou ▾), número grande do ponto escolhido, data, gráfico e dica. */
function ChartCard(props: {
  head: ComponentChildren;
  big?: number | null;
  caption?: string;
  hint?: string;
  lang: string;
  /** Valores escondidos (👁️): o número grande e a legenda passam a "•••••". */
  hidden?: boolean;
  children: ComponentChildren;
}) {
  return (
    <section class="card">
      <div class="an-head">{props.head}</div>
      {props.big != null && <p class="an-bignum">{props.hidden ? HIDDEN : <BigMoney value={props.big} lang={props.lang} />}</p>}
      {props.caption && <p class="an-caption muted small-text">{props.caption}</p>}
      {props.children}
      {props.hint && <p class="muted small-text">{props.hint}</p>}
    </section>
  );
}

const emptyCard = (head: ComponentChildren, lang: string) => (
  <ChartCard head={head} lang={lang}>
    <p class="muted">{t('an.empty')}</p>
  </ChartCard>
);

/** Barras de despesas, receitas, poupança ou investido (escolhe-se no ▾). Até 12 barras, todas mostram o valor. */
function BarsCard(props: ChartCtx & { hasInvestments: boolean }) {
  const [series, setSeries] = useState<Series>('expense');
  const pk = usePick(props, true, series);
  const head = (
    <label class="an-pick">
      <select aria-label={t('an.pickChart')} value={series} onChange={(e) => setSeries(e.currentTarget.value as Series)}>
        {SERIES.filter((s) => s !== 'invested' || props.hasInvestments).map((s) => (
          <option key={s} value={s}>{t(`an.${s}` as Key)}</option>
        ))}
      </select>
    </label>
  );
  if (pk.last < 0) return emptyCard(head, props.lang);
  const plain = (n: number) =>
    new Intl.NumberFormat(props.lang, Math.abs(n) < 10_000 ? { maximumFractionDigits: 0, useGrouping: false } : { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  const points = props.buckets.map((b, i) => ({ label: pk.label(i, 'short'), value: b.future ? null : b[series] }));
  return (
    <ChartCard head={head} big={points[pk.idx].value} caption={pk.label(pk.idx, 'long')} hint={t('an.hintBars', { unit: pk.unit })} lang={props.lang}>
      <BarChart points={points} sel={pk.idx} short={pk.short} plain={plain} onScrub={pk.onScrub} />
    </ChartCard>
  );
}

/** Receitas, despesas e poupança (em dias, acumuladas). Ao arrastar, a legenda mostra os três valores. */
/** `goal`: meta mensal (1/12 da anual) para desenhar a linha da meta; null = meta desligada. */
function TrioCard(props: ChartCtx & { goal: number | null }) {
  const pk = usePick(props, false);
  const { buckets: bs, step } = props;
  const head = <h2>{t('an.trio')}</h2>;
  if (pk.last < 0) return emptyCard(head, props.lang);
  const lines: ChartLine[] = TRIO.map((l) => {
    const raw = bs.map((b) => b[l.key]);
    const vals = step === 'day' ? cumulative(raw) : raw;
    return { key: l.key, cls: l.cls, label: t(`an.${l.key}` as Key), values: vals.map((v, i) => (bs[i].future ? null : v)) };
  });
  const savings = lines[2].values;
  const g = props.goal;
  if (g !== null) {
    // Em dias, a meta do mês vai crescendo até ao fim do mês; em meses, é a mesma em cada mês.
    const values = bs.map((b, i) => (b.future ? null : step === 'day' ? round2((g * (i + 1)) / bs.length) : g));
    lines.push({ key: 'goal', cls: 'ln-goal', label: t('an.goal'), values });
  }
  return (
    <ChartCard
      head={head}
      big={savings[pk.idx]}
      caption={t(step === 'day' ? 'an.trioUntil' : 'an.trioIn', { date: pk.label(pk.idx, 'long') })}
      hint={step === 'day' ? t('an.hintTrioDay') : t('an.hintLines', { unit: pk.unit })}
      lang={props.lang}
    >
      <LineChart lines={lines} sel={pk.idx} active={pk.active} legend ends={pk.ends} short={pk.short} onScrub={pk.onScrub} />
    </ChartCard>
  );
}

const HIDDEN = '•••••';
const HIDE_KEY = 'nw-hidden';

/** Esconder valores (👁️): fica guardado neste dispositivo. */
function useHidden(): [boolean, () => void] {
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE_KEY) === '1');
  const toggle = () => {
    localStorage.setItem(HIDE_KEY, hidden ? '0' : '1');
    setHidden(!hidden);
  };
  return [hidden, toggle];
}

/** Património: soma de todas as contas com saldo conferido (a parte do utilizador), no fim de cada ponto. */
function NetWorthCard(props: ChartCtx & { netWorth: NetWorth }) {
  const pk = usePick(props, false);
  const [hidden, toggleHidden] = useHidden();
  const { values: v, missing } = props.netWorth;
  const head = (
    <>
      <h2>{t('an.networth')}</h2>
      <button type="button" class="icon-btn an-eye" aria-pressed={hidden} aria-label={t(hidden ? 'an.showValues' : 'an.hideValues')} onClick={toggleHidden}>
        {hidden ? '🙈' : '👁️'}
      </button>
    </>
  );
  if (pk.last < 0) return emptyCard(head, props.lang);
  const toAccounts = () => navigate('/accounts');
  if (lastIndex(v) < 0) {
    return (
      <ChartCard head={head} lang={props.lang}>
        <div class="an-nw-none">
          <p class="muted">{t('an.nwNone')}</p>
          <button class="btn small" onClick={toAccounts}>{t('an.nwCheck')} →</button>
        </div>
      </ChartCard>
    );
  }
  const first = firstIndex(v);
  const diff = (v[pk.idx] ?? 0) - (v[first] ?? 0);
  return (
    <ChartCard
      head={head}
      big={v[pk.idx]}
      hidden={hidden}
      caption={
        v[pk.idx] === null
          ? t('an.nwBefore')
          : `${t('an.nwChange', { amount: hidden ? HIDDEN : (diff > 0 ? '+' : '') + props.money(diff), date: pk.label(first, 'mid') })} · ${pk.label(pk.idx, 'long')}`
      }
      hint={t('an.nwHint', { unit: pk.unit, date: pk.label(first, 'long') })}
      lang={props.lang}
    >
      <LineChart lines={[{ key: 'nw', cls: 'ln-nw', label: t('an.networth'), values: v }]} sel={pk.idx} active={pk.active} area ends={pk.ends} short={pk.short} onScrub={pk.onScrub} />
      {missing.length > 0 && (
        <p class="small-text">
          ⚠️ {t('an.nwMissing', { names: missing.map((a) => a.name).join(', ') })}{' '}
          <button class="link-btn" onClick={toAccounts}>{t('an.nwCheck')}</button>
        </p>
      )}
    </ChartCard>
  );
}
