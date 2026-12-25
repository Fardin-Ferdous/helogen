// "AI" auto-draw (owner 2026-12-14: keep the |✧| AI button on the drawing rail). Reads the chart's own bars and draws
// the strongest support and resistance levels and the current trend lines. Plain arithmetic on the prices shown, in
// the browser: no outside AI service, no key, nothing sent anywhere. Not advice: the drawings are ordinary drawings
// the customer can move, change or delete.
import type { OhlcBar, Pt } from './shapes';

export interface AutoLine { kind: 'hray' | 'trend'; pts: Pt[]; role: 'support' | 'resistance' | 'up' | 'down'; touches: number }
export const AUTO_PREFIX = 'AI ';
const SIDE = 3; // bars each side of a swing high/low

/** Swing highs and lows: a bar whose high (low) is the highest (lowest) of the bars SIDE either side of it. */
export function swings(bars: readonly OhlcBar[], side = SIDE): { hi: number[]; lo: number[] } {
  const hi: number[] = [], lo: number[] = [];
  for (let i = side; i < bars.length - side; i++) {
    let isHi = true, isLo = true;
    for (let j = i - side; j <= i + side && (isHi || isLo); j++) {
      if (j === i) continue;
      if (bars[j]!.h >= bars[i]!.h) isHi = false;
      if (bars[j]!.l <= bars[i]!.l) isLo = false;
    }
    if (isHi) hi.push(i);
    if (isLo) lo.push(i);
  }
  return { hi, lo };
}

/** Average bar range, the yardstick for "the same level". */
function avgRange(bars: readonly OhlcBar[]): number {
  const n = Math.min(bars.length, 100);
  let s = 0;
  for (let i = bars.length - n; i < bars.length; i++) s += bars[i]!.h - bars[i]!.l;
  return n ? s / n : 0;
}

/** Price levels where swings bunch up: each group's average price, how many swings touched it, and the first one. */
function clusters(prices: { p: number; t: number }[], tol: number): { p: number; touches: number; t: number }[] {
  const sorted = [...prices].sort((a, b) => a.p - b.p);
  // A group is never wider than `tol` from its lowest swing, so a slow drift does not chain into one huge "level".
  const out: { sum: number; n: number; t: number; first: number }[] = [];
  for (const q of sorted) {
    const g = out[out.length - 1];
    if (g && q.p - g.first <= tol) { g.sum += q.p; g.n++; g.t = Math.min(g.t, q.t); } else out.push({ sum: q.p, n: 1, t: q.t, first: q.p });
  }
  return out.map((g) => ({ p: g.sum / g.n, touches: g.n, t: g.t }));
}

/** Up to `per` support levels under the last close and resistance levels over it (most touched first, at least 2
 *  touches), plus a rising line through the last two higher swing lows and a falling line through the last two lower
 *  swing highs, when the market made them. Empty when there are too few bars. */
export function autoDraw(bars: readonly OhlcBar[], per = 2): AutoLine[] {
  if (bars.length < SIDE * 2 + 5) return [];
  const last = bars[bars.length - 1]!;
  const r = avgRange(bars);
  if (!(r > 0)) return [];
  const { hi, lo } = swings(bars);
  const levels = clusters([...hi.map((i) => ({ p: bars[i]!.h, t: bars[i]!.t })), ...lo.map((i) => ({ p: bars[i]!.l, t: bars[i]!.t }))], r * 0.5)
    .filter((c) => c.touches >= 2);
  const pick = (list: typeof levels) => [...list].sort((a, b) => b.touches - a.touches || Math.abs(a.p - last.c) - Math.abs(b.p - last.c)).slice(0, per);
  const out: AutoLine[] = [
    ...pick(levels.filter((c) => c.p < last.c)).map((c): AutoLine => ({ kind: 'hray', pts: [{ t: c.t, p: c.p }], role: 'support', touches: c.touches })),
    ...pick(levels.filter((c) => c.p > last.c)).map((c): AutoLine => ({ kind: 'hray', pts: [{ t: c.t, p: c.p }], role: 'resistance', touches: c.touches })),
  ];
  const l1 = lo[lo.length - 2], l2 = lo[lo.length - 1];
  if (l1 !== undefined && l2 !== undefined && bars[l2]!.l > bars[l1]!.l) out.push({ kind: 'trend', pts: [{ t: bars[l1]!.t, p: bars[l1]!.l }, { t: bars[l2]!.t, p: bars[l2]!.l }], role: 'up', touches: 2 });
  const h1 = hi[hi.length - 2], h2 = hi[hi.length - 1];
  if (h1 !== undefined && h2 !== undefined && bars[h2]!.h < bars[h1]!.h) out.push({ kind: 'trend', pts: [{ t: bars[h1]!.t, p: bars[h1]!.h }, { t: bars[h2]!.t, p: bars[h2]!.h }], role: 'down', touches: 2 });
  return out;
}
