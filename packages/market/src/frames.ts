/**
 * Chart frames of the web terminal, in minutes (owner's brief 2026-12-14, "Timeframes"). Safe for the browser: no I/O.
 *
 * Minutes to weeks are fixed lengths. Every frame up to a day starts on a whole multiple of its length from the Unix
 * epoch (UTC), so 4h bars start at 00, 04, 08 … UTC. Weeks start on Monday 00:00 UTC (2W counts weeks from Monday
 * 1970-01-05). Months are calendar months: 1M on the 1st, 3M on Jan/Apr/Jul/Oct, 6M on Jan/Jul, 12M on Jan 1. These
 * are the rules the price sources use for their own bars, so a grouped bar never mixes two of their bars' halves.
 *
 * Months are written as 43,200 × k (k = 1, 3, 6, 12): a code, not a length. Use frameMs only for spacing.
 */
export const MONTH = 43_200;
export const FRAME_GROUPS = [
  { id: 'minutes', frames: [1, 2, 3, 5, 10, 15, 30, 45] },
  { id: 'hours', frames: [60, 120, 180, 240, 360, 480, 720] },
  { id: 'days', frames: [1_440, 2_880, 4_320] },
  { id: 'weeks', frames: [10_080, 20_160] },
  { id: 'months', frames: [MONTH, 3 * MONTH, 6 * MONTH, 12 * MONTH] },
] as const;
export type FrameGroup = (typeof FRAME_GROUPS)[number]['id'];
export const FRAMES: readonly number[] = FRAME_GROUPS.flatMap((g) => [...g.frames]);
export const isFrame = (v: unknown): v is number => typeof v === 'number' && FRAMES.includes(v);

const MIN = 60_000, DAY = 86_400_000, WEEK = 7 * DAY;
const MONDAY0 = 4 * DAY; // 1970-01-05 00:00 UTC

export const isMonthFrame = (tf: number) => tf >= MONTH && tf % MONTH === 0;

/** Nominal length in ms (a month counts as 30 days): spacing past the last bar, refresh times. */
export function frameMs(tf: number): number { return tf * MIN; }

/** Start of the bar that time `t` (ms) falls in. */
export function frameStart(tf: number, t: number): number {
  if (isMonthFrame(tf)) {
    const k = tf / MONTH;
    const d = new Date(t);
    const m = d.getUTCFullYear() * 12 + d.getUTCMonth();
    const s = m - (((m % k) + k) % k);
    return Date.UTC(Math.floor(s / 12), s % 12, 1);
  }
  if (tf >= 10_080 && tf % 10_080 === 0) {
    const len = (tf / 10_080) * WEEK;
    return Math.floor((t - MONDAY0) / len) * len + MONDAY0;
  }
  const ms = tf * MIN;
  return Math.floor(t / ms) * ms;
}

/** Start of the bar after the one starting at `start`. */
export function nextFrameStart(tf: number, start: number): number {
  if (isMonthFrame(tf)) { const d = new Date(start); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + tf / MONTH, 1); }
  return start + tf * MIN;
}

/** "1m", "45m", "2h", "1D", "2W", "3M" … */
export function frameLabel(tf: number): string {
  if (isMonthFrame(tf)) return `${tf / MONTH}M`;
  if (tf >= 10_080 && tf % 10_080 === 0) return `${tf / 10_080}W`;
  if (tf >= 1_440 && tf % 1_440 === 0) return `${tf / 1_440}D`;
  if (tf >= 60 && tf % 60 === 0) return `${tf / 60}h`;
  return `${tf}m`;
}

export interface FrameBar { t: number; o: number; h: number; l: number; c: number; v?: number }

/** Bars (oldest first) grouped into `tf`: first open, highest high, lowest low, last close, summed volume. */
export function groupFrames<B extends FrameBar>(bars: readonly B[], tf: number): FrameBar[] {
  const out: FrameBar[] = [];
  for (const b of bars) {
    const t = frameStart(tf, b.t);
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c;
      if (b.v !== undefined) last.v = (last.v ?? 0) + b.v;
    } else if (!last || t > last.t) out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, ...(b.v !== undefined ? { v: b.v } : {}) });
  }
  return out;
}

/**
 * A live price applied to the bars (oldest first, not changed): it widens the bar its time falls in, or starts the
 * next bar. A price older than the newest bar is ignored, so history is never rewritten by a late quote.
 */
export function applyTick<B extends FrameBar>(bars: readonly B[], tf: number, t: number, price: number): FrameBar[] | null {
  if (!Number.isFinite(t) || !(price > 0)) return null;
  const last = bars[bars.length - 1];
  const start = frameStart(tf, t);
  if (!last) return [{ t: start, o: price, h: price, l: price, c: price, v: 0 }];
  if (start < last.t) return null;
  if (start === last.t) {
    if (last.c === price && last.h >= price && last.l <= price) return null; // nothing changed: keep the same array
    return [...bars.slice(0, -1), { ...last, h: Math.max(last.h, price), l: Math.min(last.l, price), c: price }];
  }
  return [...bars, { t: start, o: price, h: price, l: price, c: price, v: 0 }];
}

/**
 * Newer bars over older ones: every bar from the first fresh bar's time on comes from `fresh`, the older ones stay.
 * Both oldest first. `cap` keeps the newest bars only.
 */
export function mergeFresh<B extends FrameBar>(old: readonly B[], fresh: readonly B[], cap = 20_000): B[] {
  if (!fresh.length) return old.slice(-cap);
  const from = fresh[0]!.t;
  return [...old.filter((b) => b.t < from), ...fresh].slice(-cap);
}

/** Older bars put in front of the loaded ones (no bar twice). Both oldest first. */
export function prependOlder<B extends FrameBar>(older: readonly B[], have: readonly B[], cap = 20_000): B[] {
  if (!have.length) return older.slice(-cap);
  const first = have[0]!.t;
  const add = older.filter((b) => b.t < first);
  return [...add, ...have].slice(0, cap);
}
