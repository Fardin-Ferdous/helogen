/**
 * Chart geometry (Step 26): the server works out every bar, tick and label; the page only draws SVG with the design
 * tokens. No script runs in the browser; each day carries its own text for the native hover tip and the table beside
 * the chart stays the accessible view. One series per chart, one axis, zero always on the axis.
 */
import type { DayRange } from './range.ts';

export interface ChartPoint { label: string; value: number; text: string }
export interface Bar { x: number; y: number; w: number; h: number; negative: boolean; label: string; text: string; hitX: number; hitW: number }
export interface BarChart { width: number; height: number; plot: { left: number; top: number; right: number; bottom: number }; zeroY: number; bars: Bar[]; ticks: { y: number; text: string }[]; xLabels: { x: number; text: string }[]; empty: boolean }

const DAY = 86_400_000;
/** Every day of the range in order, with the value given for it or zero. */
export function fillDays<T>(r: DayRange, get: (day: string) => T | undefined, zero: T): { day: string; value: T }[] {
  const out: { day: string; value: T }[] = [];
  for (let t = Date.parse(`${r.from}T00:00:00Z`), end = Date.parse(`${r.to}T00:00:00Z`); t <= end; t += DAY) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push({ day, value: get(day) ?? zero });
  }
  return out;
}

/** A "nice" step (1, 2 or 5 × 10^n) giving about `count` intervals over the span. */
export function niceStep(span: number, count = 4): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const raw = span / count, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

/** Short number for the axis: 1,250 → "1.3k", 2,000,000 → "2M". */
export function shortNumber(v: number): string {
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  const t = (n: number, u: string) => `${s}${(Math.round(n * 10) / 10).toString()}${u}`;
  return a >= 1e9 ? t(a / 1e9, 'B') : a >= 1e6 ? t(a / 1e6, 'M') : a >= 1e3 ? t(a / 1e3, 'k') : `${s}${Math.round(a * 100) / 100}`;
}

export function barChart(points: ChartPoint[], o: { width?: number; height?: number; maxLabels?: number; integer?: boolean } = {}): BarChart {
  const width = o.width ?? 640, height = o.height ?? 200;
  const plot = { left: 48, top: 8, right: width - 8, bottom: height - 24 };
  const vals = points.map((p) => (Number.isFinite(p.value) ? p.value : 0));
  let hi = Math.max(0, ...vals), lo = Math.min(0, ...vals);
  const empty = hi === 0 && lo === 0;
  if (empty) hi = 1;
  const step = o.integer ? Math.max(1, niceStep(hi - lo)) : niceStep(hi - lo); // counts: whole-number ticks
  hi = Math.ceil(hi / step) * step; lo = Math.floor(lo / step) * step;
  const span = hi - lo || 1, ph = plot.bottom - plot.top;
  const y = (v: number) => plot.top + ((hi - v) / span) * ph;
  const zeroY = y(0);
  const n = Math.max(points.length, 1), slot = (plot.right - plot.left) / n;
  const gap = slot > 6 ? 2 : 0, w = Math.max(1, slot - gap);
  const bars = points.map((p, i) => {
    const v = vals[i]!, top = y(Math.max(v, 0)), bottom = y(Math.min(v, 0));
    const h = v === 0 ? 0 : Math.max(1, bottom - top);
    return { x: plot.left + i * slot + gap / 2, y: v < 0 ? zeroY : zeroY - h, w, h, negative: v < 0, label: p.label, text: p.text, hitX: plot.left + i * slot, hitW: slot };
  });
  const ticks: { y: number; text: string }[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push({ y: y(v), text: shortNumber(Math.round(v * 1e6) / 1e6) });
  const every = Math.max(1, Math.ceil(points.length / (o.maxLabels ?? 6)));
  const xLabels = points.map((p, i) => ({ i, p })).filter(({ i }) => i % every === 0).map(({ i, p }) => ({ x: plot.left + i * slot + slot / 2, text: p.label }));
  return { width, height, plot, zeroY, bars, ticks, xLabels, empty };
}
