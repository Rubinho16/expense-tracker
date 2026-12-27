/**
 * Gráficos da Análise, desenhados em SVG (sem bibliotecas): barras e linhas.
 * Tocar e arrastar o dedo percorre os pontos; quem usa o gráfico decide o que mostrar com o índice escolhido.
 */
import { useEffect, useRef, useState } from 'preact/hooks';

const H = 220;
const PAD = 8;
const BOTTOM = H - 22;

/** Largura do gráfico, atualizada quando o ecrã muda de tamanho (por exemplo, ao rodar o telefone). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setW(el.clientWidth || 320);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

/** Tocar e arrastar: chama `onScrub` com o índice do ponto debaixo do dedo e com null ao largar. */
function useScrub(indexAt: (x: number) => number, onScrub: (i: number | null) => void) {
  const on = useRef(false);
  const at = (e: PointerEvent) => indexAt(e.clientX - (e.currentTarget as HTMLElement).getBoundingClientRect().left);
  const end = () => {
    if (!on.current) return;
    on.current = false;
    onScrub(null);
  };
  return {
    onPointerDown: (e: PointerEvent) => {
      on.current = true;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      onScrub(at(e));
    },
    onPointerMove: (e: PointerEvent) => {
      if (on.current) onScrub(at(e));
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}

const clamp = (i: number, max: number) => Math.max(0, Math.min(i, max));
/** Primeiro ponto com valor (antes do ponto zero, o património é null). 0 se nenhum. */
export const firstIndex = (vals: (number | null)[]): number => Math.max(0, vals.findIndex((v) => v !== null));
/** Último ponto com valor (os pontos depois de hoje são null). −1 = nenhum. */
export const lastIndex = (vals: (number | null)[]): number => {
  for (let i = vals.length - 1; i >= 0; i--) if (vals[i] !== null) return i;
  return -1;
};
const scaleY = (lo: number, hi: number, top: number) => (v: number) => BOTTOM - ((v - lo) / (hi - lo || 1)) * (BOTTOM - top);

/* ───────────── Barras ───────────── */

export interface BarPoint {
  label: string;
  /** null = depois de hoje. */
  value: number | null;
}

/** Barra escolhida a cor e as outras a cinzento. Até 12 barras, todas mostram o valor; com mais, só a escolhida. */
export function BarChart(props: {
  points: BarPoint[];
  sel: number;
  /** Valor por cima de uma só barra (com moeda). */
  short: (n: number) => string;
  /** Valor por cima de cada barra, quando cabem todos (sem moeda). */
  plain: (n: number) => string;
  onScrub: (i: number | null) => void;
}) {
  const { ref, w } = useWidth();
  const { points: ps, sel } = props;
  const n = ps.length;
  const last = lastIndex(ps.map((p) => p.value));
  const slot = w / Math.max(n, 1);
  const scrub = useScrub((x) => clamp(Math.floor(x / slot), last), props.onScrub);
  const vals = ps.map((p) => p.value ?? 0);
  const y = scaleY(Math.min(0, ...vals), Math.max(0, ...vals), 22);
  const y0 = y(0);
  const bw = Math.min(slot * 0.62, 44);
  const few = n <= 12;
  const every = Math.ceil(n / 7);
  return (
    <div ref={ref} class="an-chart" {...scrub}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
        <line class="an-base" x1={0} x2={w} y1={y0} y2={y0} />
        {ps.map((p, i) => {
          const cx = i * slot + slot / 2;
          const on = i === sel;
          const v = p.value;
          const top = v === null ? y0 : y(v);
          const h = Math.max(Math.abs(y0 - top), 2);
          const yTop = Math.min(y0, top);
          return (
            <g key={i}>
              {v !== null && <rect class={'an-barr' + (on ? ' on' : '')} x={cx - bw / 2} y={yTop} width={bw} height={h} rx={Math.min(6, bw / 3)} />}
              {v !== null && (few || on) && (
                <text class={'an-val' + (on ? ' on' : '')} x={few ? cx : Math.max(30, Math.min(cx, w - 30))} y={v >= 0 ? yTop - 6 : yTop + h + 13}>
                  {few ? props.plain(v) : props.short(v)}
                </text>
              )}
              {(few || on || (i % every === 0 && Math.abs(i - sel) > 2)) && (
                <text class={on ? 'on' : ''} x={cx} y={H - 6}>
                  {p.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* ───────────── Linhas ───────────── */

export interface ChartLine {
  key: string;
  /** Classe CSS com a cor e o traço da linha (contínuo, tracejado, pontilhado). */
  cls: string;
  label: string;
  /** null = depois de hoje. */
  values: (number | null)[];
}

/**
 * Uma ou mais linhas. `area`: sombreado por baixo e escala ajustada aos valores (património).
 * `legend`: legenda no canto superior direito; ao arrastar, mostra o valor de cada linha nesse ponto.
 */
export function LineChart(props: {
  lines: ChartLine[];
  sel: number;
  active: boolean;
  area?: boolean;
  legend?: boolean;
  /** Datas do primeiro e do último ponto, por baixo do gráfico. */
  ends: [string, string];
  short: (n: number) => string;
  onScrub: (i: number | null) => void;
}) {
  const { ref, w } = useWidth();
  const { lines, sel } = props;
  const n = Math.max(0, ...lines.map((l) => l.values.length));
  const last = Math.max(-1, ...lines.map((l) => lastIndex(l.values)));
  const step = (w - 2 * PAD) / Math.max(n - 1, 1);
  const x = (i: number) => (n > 1 ? PAD + i * step : w / 2);
  const scrub = useScrub((px) => clamp(Math.round((px - PAD) / step), last), props.onScrub);
  const all = lines.flatMap((l) => l.values).filter((v): v is number => v !== null);
  let lo = all.length ? Math.min(...all) : 0;
  let hi = all.length ? Math.max(...all) : 0;
  if (props.area) {
    const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1;
    lo -= pad;
    hi += pad;
  } else {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  const top = props.legend ? 58 : 16;
  const y = scaleY(lo, hi, top);
  const pts = (vals: (number | null)[]) =>
    vals.map((v, i) => (v === null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter((p): p is string => p !== null);
  const areaPts = props.area && lines[0] ? pts(lines[0].values) : [];
  return (
    <div ref={ref} class="an-chart" {...scrub}>
      {props.legend && (
        <div class="an-legend">
          {lines.map((l) => {
            const v = l.values[sel];
            return (
              <span key={l.key}>
                <svg width="22" height="8" aria-hidden="true">
                  <line class={'an-ln ' + l.cls} x1="2" y1="4" x2="20" y2="4" />
                </svg>
                {l.label}
                {props.active && v !== null && v !== undefined && <b>{props.short(v)}</b>}
              </span>
            );
          })}
        </div>
      )}
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} aria-hidden="true">
        {!props.area && <line class="an-base" x1={0} x2={w} y1={y(0)} y2={y(0)} />}
        {areaPts.length > 0 && <polygon class="an-area" points={`${areaPts.join(' ')} ${x(last).toFixed(1)},${BOTTOM} ${x(firstIndex(lines[0].values)).toFixed(1)},${BOTTOM}`} />}
        {lines.map((l) => (
          <polyline key={l.key} class={'an-ln ' + l.cls} points={pts(l.values).join(' ')} />
        ))}
        {props.active && <line class="an-cursor" x1={x(sel)} x2={x(sel)} y1={top - 10} y2={BOTTOM} />}
        {lines.map((l) => {
          const v = l.values[sel];
          return v === null || v === undefined ? null : <circle key={l.key} class={'an-dot ' + l.cls} cx={x(sel)} cy={y(v)} r={props.active ? 5.5 : 4} />;
        })}
        <text class="start" x={2} y={H - 6}>{props.ends[0]}</text>
        <text class="end" x={w - 2} y={H - 6}>{props.ends[1]}</text>
      </svg>
    </div>
  );
}
