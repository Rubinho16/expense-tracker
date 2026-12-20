/** Datas de CSV com formatos configuráveis: tokens YYYY, YY, MM, DD, HH, mm, ss. */

export const DATE_FORMATS = [
  'YYYY-MM-DD HH:mm:ss',
  'YYYY-MM-DD HH:mm',
  'YYYY-MM-DD',
  'YYYY-MM-DDTHH:mm:ss',
  'DD/MM/YYYY HH:mm:ss',
  'DD/MM/YYYY HH:mm',
  'DD/MM/YYYY',
  'DD-MM-YYYY',
  'DD.MM.YYYY',
  'YYYY/MM/DD',
  'MM/DD/YYYY HH:mm:ss',
  'MM/DD/YYYY',
] as const;

const TOKEN: Record<string, string> = {
  YYYY: '(\\d{4})',
  YY: '(\\d{2})',
  MM: '(\\d{1,2})',
  DD: '(\\d{1,2})',
  HH: '(\\d{1,2})',
  mm: '(\\d{2})',
  ss: '(\\d{2})',
};

const cache = new Map<string, { re: RegExp; order: string[] }>();

function compile(format: string) {
  let c = cache.get(format);
  if (c) return c;
  const order: string[] = [];
  const src = format.replace(/YYYY|YY|MM|DD|HH|mm|ss|[^YMDHms]+/g, (m) => {
    if (TOKEN[m]) {
      order.push(m);
      return TOKEN[m];
    }
    return m.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  });
  c = { re: new RegExp(`^${src}$`), order };
  cache.set(format, c);
  return c;
}

export interface ParsedDate {
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm:ss, ou null se o formato não tem hora. */
  time: string | null;
}

export function parseDateTime(input: string, format: string): ParsedDate | null {
  const { re, order } = compile(format);
  const m = re.exec(input.trim());
  if (!m) return null;
  const v: Record<string, number> = {};
  order.forEach((tok, i) => (v[tok] = Number(m[i + 1])));
  let year = v.YYYY;
  if (year === undefined) year = 2000 + v.YY;
  const month = v.MM;
  const day = v.DD;
  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) return null;
  const hasTime = v.HH !== undefined;
  const hh = v.HH ?? 0;
  const mi = v.mm ?? 0;
  const ss = v.ss ?? 0;
  if (hh > 23 || mi > 59 || ss > 59) return null;
  const p2 = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${String(year).padStart(4, '0')}-${p2(month)}-${p2(day)}`,
    time: hasTime ? `${p2(hh)}:${p2(mi)}:${p2(ss)}` : null,
  };
}

/** Escolhe o primeiro formato que interpreta todas as amostras não vazias. */
export function detectDateFormat(samples: string[]): string | null {
  const vals = samples.map((s) => s.trim()).filter(Boolean);
  if (!vals.length) return null;
  for (const f of DATE_FORMATS) if (vals.every((s) => parseDateTime(s, f))) return f;
  return null;
}
