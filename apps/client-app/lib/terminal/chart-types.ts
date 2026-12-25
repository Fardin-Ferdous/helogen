// Chart types (owner's brief §11, 2026-12-14). Time-based types draw the customer's own bars in another way; brick
// types (Renko, Kagi, Point & Figure, Range, Line break) build new bars from them. Every built bar keeps the time of
// the customer bar that finished it (plus a millisecond per extra bar from the same candle, so times stay in order),
// so drawings, the crosshair and the time scale keep working. Box sizes are worked out from the chart's own prices
// (ATR 14, rounded to 1, 2, 2.5 or 5 × 10ⁿ) unless the customer sets one.

export interface TBar { t: number; o: number; h: number; l: number; c: number; v: number; /** Kagi: thick (yang) line. */ thick?: boolean }

export const CHART_TYPES = ['candles', 'hollow', 'bars', 'line', 'area', 'baseline', 'heikin', 'renko', 'kagi', 'pnf', 'range', 'linebreak'] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const isChartType = (v: unknown): v is ChartType => (CHART_TYPES as readonly unknown[]).includes(v);
/** Types whose bars are built from price moves, not one per time period. */
export const BRICK_TYPES: readonly ChartType[] = ['renko', 'kagi', 'pnf', 'range', 'linebreak'];
/** At most this many built bars are kept (the newest). */
export const BRICKS_MAX = 5_000;

/** A box size that reads well: 1, 2, 2.5 or 5 times a power of ten, at least one price step. */
export function niceBox(x: number, step: number): number {
  if (!Number.isFinite(x) || x <= 0) return step;
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  const nice = (m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.75 ? 2.5 : m < 7.5 ? 5 : 10) * p;
  return Math.max(step, nice);
}

/** Average true range (Wilder, 14) of the last bars, used for automatic box sizes. */
export function autoBox(bars: readonly TBar[], step: number, len = 14): number {
  if (bars.length < 2) return step;
  let a: number | null = null;
  const from = Math.max(1, bars.length - 500);
  for (let i = from; i < bars.length; i++) {
    const b = bars[i]!, pc = bars[i - 1]!.c;
    const tr = Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
    a = a === null ? tr : (a * (len - 1) + tr) / len;
  }
  return niceBox(a ?? step, step);
}

export function heikinAshi(bars: readonly TBar[]): TBar[] {
  const out: TBar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const c = (b.o + b.h + b.l + b.c) / 4;
    const o = i ? (out[i - 1]!.o + out[i - 1]!.c) / 2 : (b.o + b.c) / 2;
    out.push({ t: b.t, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c), v: b.v });
  }
  return out;
}

/** Keeps times strictly increasing when one candle makes several bars. */
function stamp(out: TBar[], t: number): number {
  const last = out[out.length - 1];
  return last && t <= last.t ? last.t + 1 : t;
}
const cap = (a: TBar[]) => (a.length > BRICKS_MAX ? a.slice(-BRICKS_MAX) : a);

/** Renko on closes: a brick each time the close moves one box past the last brick (two boxes to turn). */
export function renko(bars: readonly TBar[], box: number): TBar[] {
  const out: TBar[] = [];
  if (!bars.length || !(box > 0)) return out;
  let base = Math.floor(bars[0]!.c / box) * box; // top of the last up brick / bottom of the last down brick
  let dir = 0;
  let vol = 0;
  for (const b of bars) {
    vol += b.v;
    for (let guard = 0; guard < 10_000; guard++) {
      if (b.c >= base + box * (dir < 0 ? 2 : 1)) {
        const o = dir < 0 ? base + box : base;
        out.push({ t: stamp(out, b.t), o, c: o + box, h: o + box, l: o, v: vol }); vol = 0;
        base = o + box; dir = 1;
      } else if (b.c <= base - box * (dir > 0 ? 2 : 1)) {
        const o = dir > 0 ? base - box : base;
        out.push({ t: stamp(out, b.t), o, c: o - box, h: o, l: o - box, v: vol }); vol = 0;
        base = o - box; dir = -1;
      } else break;
    }
  }
  return cap(out);
}

/** Range bars: each bar spans exactly one range from its open; a candle's high and low are walked in the order its
 *  direction suggests (down candles reach their high first). */
export function rangeBars(bars: readonly TBar[], range: number): TBar[] {
  const out: TBar[] = [];
  if (!bars.length || !(range > 0)) return out;
  let cur: TBar | null = null;
  const feed = (p: number, t: number, v: number) => {
    let c: TBar = cur ?? { t, o: p, h: p, l: p, c: p, v: 0 };
    c.v += v;
    for (let guard = 0; guard < 10_000; guard++) {
      if (p > c.l + range) {
        const top: number = c.l + range;
        out.push({ ...c, t: stamp(out, t), h: top, c: top });
        c = { t, o: top, h: top, l: top, c: top, v: 0 };
      } else if (p < c.h - range) {
        const bot: number = c.h - range;
        out.push({ ...c, t: stamp(out, t), l: bot, c: bot });
        c = { t, o: bot, h: bot, l: bot, c: bot, v: 0 };
      } else break;
    }
    c.h = Math.max(c.h, p); c.l = Math.min(c.l, p); c.c = p;
    cur = c;
  };
  for (const b of bars) {
    const path = b.c >= b.o ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c];
    path.forEach((p, j) => feed(p, b.t, j === 3 ? b.v : 0));
  }
  const last = cur as TBar | null;
  if (last) out.push({ ...last, t: stamp(out, last.t) }); // the bar still forming
  return cap(out);
}

/** Kagi on closes: the line turns when price moves back by the reversal amount; it is thick (yang) above the last
 *  shoulder and thin (yin) below the last waist. Each bar is one vertical stroke: o = start, c = end. */
export function kagi(bars: readonly TBar[], rev: number): TBar[] {
  const out: TBar[] = [];
  if (bars.length < 2 || !(rev > 0)) return out;
  let start = bars[0]!.c, end = start, dir = 0, thick = true;
  let shoulder = Infinity, waist = -Infinity, t = bars[0]!.t, vol = 0;
  for (const b of bars) {
    const p = b.c;
    vol += b.v;
    if (dir === 0) {
      if (Math.abs(p - start) >= rev) { dir = p > start ? 1 : -1; end = p; t = b.t; }
      continue;
    }
    if ((dir > 0 && p > end) || (dir < 0 && p < end)) { end = p; t = b.t; }
    else if ((dir > 0 && end - p >= rev) || (dir < 0 && p - end >= rev)) {
      out.push({ t: stamp(out, t), o: start, c: end, h: Math.max(start, end), l: Math.min(start, end), v: vol, thick }); vol = 0;
      if (dir > 0) shoulder = end; else waist = end;
      start = end; end = p; dir = -dir; t = b.t;
    }
    if (dir > 0 && end > shoulder) thick = true;
    if (dir < 0 && end < waist) thick = false;
  }
  if (dir !== 0) out.push({ t: stamp(out, t), o: start, c: end, h: Math.max(start, end), l: Math.min(start, end), v: vol, thick });
  return cap(out);
}

/** Point & Figure on high/low: X columns rise, O columns fall, a new column needs `rev` boxes back. Each bar is one
 *  column: o = first box, c = last box, h/l its top and bottom. */
export function pointFigure(bars: readonly TBar[], box: number, rev = 3): TBar[] {
  const out: TBar[] = [];
  if (!bars.length || !(box > 0)) return out;
  let dir = 0, top = Math.floor(bars[0]!.c / box) * box, bot = top, t = bars[0]!.t, vol = 0;
  const push = () => out.push({ t: stamp(out, t), o: dir > 0 ? bot : top, c: dir > 0 ? top : bot, h: top, l: bot, v: vol });
  for (const b of bars) {
    vol += b.v;
    const hi = Math.floor(b.h / box) * box, lo = Math.ceil(b.l / box) * box;
    if (dir === 0) {
      if (hi >= top + box) { dir = 1; top = hi; t = b.t; } else if (lo <= bot - box) { dir = -1; bot = lo; t = b.t; }
      continue;
    }
    if (dir > 0) {
      if (hi > top) { top = hi; t = b.t; }
      else if (lo <= top - box * rev) { push(); vol = 0; dir = -1; top = top - box; bot = lo; t = b.t; }
    } else {
      if (lo < bot) { bot = lo; t = b.t; }
      else if (hi >= bot + box * rev) { push(); vol = 0; dir = 1; bot = bot + box; top = hi; t = b.t; }
    }
  }
  if (dir !== 0) push();
  return cap(out);
}

/** Line break (three-line by default): a new line only when the close passes the extremes of the last `lines` lines. */
export function lineBreak(bars: readonly TBar[], lines = 3): TBar[] {
  const out: TBar[] = [];
  if (!bars.length) return out;
  let vol = 0;
  for (const b of bars) {
    vol += b.v;
    const p = b.c;
    const last = out[out.length - 1];
    if (!last) { if (p !== b.o) { out.push({ t: b.t, o: b.o, c: p, h: Math.max(b.o, p), l: Math.min(b.o, p), v: vol }); vol = 0; } continue; }
    const up = last.c > last.o;
    const recent = out.slice(-lines);
    const hi = Math.max(...recent.map((x) => x.h)), lo = Math.min(...recent.map((x) => x.l));
    if (up ? p > last.c : p < last.c) { out.push({ t: stamp(out, b.t), o: last.c, c: p, h: Math.max(last.c, p), l: Math.min(last.c, p), v: vol }); vol = 0; }
    else if (up ? p < lo : p > hi) { out.push({ t: stamp(out, b.t), o: last.o, c: p, h: Math.max(last.o, p), l: Math.min(last.o, p), v: vol }); vol = 0; }
  }
  return cap(out);
}

/** The bars a chart type draws. `box` is in price units (0 or less: automatic). */
export function typeBars(type: ChartType, bars: readonly TBar[], step: number, box = 0): { bars: TBar[]; box: number | null } {
  if (type === 'heikin') return { bars: heikinAshi(bars), box: null };
  if (!BRICK_TYPES.includes(type)) return { bars: bars as TBar[], box: null };
  const size = box > 0 ? box : autoBox(bars, step);
  if (type === 'renko') return { bars: renko(bars, size), box: size };
  if (type === 'range') return { bars: rangeBars(bars, size), box: size };
  if (type === 'kagi') return { bars: kagi(bars, size), box: size };
  if (type === 'pnf') return { bars: pointFigure(bars, size), box: size };
  return { bars: lineBreak(bars), box: null };
}
