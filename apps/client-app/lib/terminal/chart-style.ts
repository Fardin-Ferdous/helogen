// Chart look chosen by the customer in the chart settings window (owner's brief §13). Colours are #rrggbb or null
// ("theme colour"), so a theme change still shows when nothing was picked. Checked strictly: it is read from the
// browser and from the customer's saved prefs, and the colours end up in a style attribute.

export interface LegendShow { title: boolean; ohlc: boolean; change: boolean; studies: boolean }
export type Precision = 'auto' | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export interface ChartStyle {
  up: string | null; down: string | null; wickUp: string | null; wickDown: string | null;
  bg: string | null; grid: string | null; cross: string | null;
  watermark: boolean; precision: Precision; legend: LegendShow;
  /** Empty space right of the newest bar, in bars, and bars on screen when a chart opens (Task 7). Optional: looks
   *  saved before them have none and use the defaults. */
  rightBars?: number; startBars?: number;
}
export const RIGHT_BARS = [0, 1, 2, 3, 5, 8, 10, 15, 20, 30, 50] as const;
export const START_BARS = [30, 50, 80, 120, 200, 300, 500] as const;
export const DEFAULT_RIGHT_BARS = 3, DEFAULT_START_BARS = 80;
export const DEFAULT_STYLE: ChartStyle = {
  up: null, down: null, wickUp: null, wickDown: null, bg: null, grid: null, cross: null,
  watermark: false, precision: 'auto', legend: { title: true, ohlc: true, change: true, studies: true },
};
export const PRECISIONS: readonly Precision[] = ['auto', 0, 1, 2, 3, 4, 5, 6, 7, 8];
export const COLOR_KEYS = ['up', 'down', 'wickUp', 'wickDown', 'bg', 'grid', 'cross'] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];
const LEGEND_KEYS = ['title', 'ohlc', 'change', 'studies'] as const;
const STYLE_KEYS = [...COLOR_KEYS, 'watermark', 'precision', 'legend'] as const;

const HEX = /^#[0-9a-f]{6}$/;
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);
const isColor = (v: unknown) => v === null || isHex(v);
export const isPrecision = (v: unknown): v is Precision => v === 'auto' || (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 8);

export function isChartStyle(v: unknown): v is ChartStyle {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  const extra = ('rightBars' in o ? 1 : 0) + ('startBars' in o ? 1 : 0);
  if (Object.keys(o).length !== STYLE_KEYS.length + extra || !STYLE_KEYS.every((k) => k in o)) return false;
  if ('rightBars' in o && !(RIGHT_BARS as readonly unknown[]).includes(o.rightBars)) return false;
  if ('startBars' in o && !(START_BARS as readonly unknown[]).includes(o.startBars)) return false;
  if (!COLOR_KEYS.every((k) => isColor(o[k])) || typeof o.watermark !== 'boolean' || !isPrecision(o.precision)) return false;
  const l = o.legend as Record<string, unknown> | null;
  return !!l && typeof l === 'object' && !Array.isArray(l) && Object.keys(l).length === LEGEND_KEYS.length && LEGEND_KEYS.every((k) => typeof l[k] === 'boolean');
}

const VAR: Record<ColorKey, string> = { up: '--tm-up', down: '--tm-down', wickUp: '--tm-up-wick', wickDown: '--tm-down-wick', bg: '--tm-chart', grid: '--tm-grid', cross: '--tm-cross' };
/** The CSS variables the chart reads (through its colour probe and stylesheet), for the colours the customer picked. */
export function styleVars(s: ChartStyle): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of COLOR_KEYS) { const c = s[k]; if (isHex(c)) out[VAR[k]] = c; }
  return out;
}
/** A short key that changes whenever the painted look changes (the canvas repaints on it). */
export const paintKey = (s: ChartStyle) => COLOR_KEYS.map((k) => s[k] ?? '-').join('|');
/** Digits shown on the price scale and in the legend. */
export const shownDigits = (s: ChartStyle, digits: number) => (s.precision === 'auto' ? digits : s.precision);
