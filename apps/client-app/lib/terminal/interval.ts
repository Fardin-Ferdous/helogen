// "Change interval" box (owner, 2026-12-14, TradingView-style): what the customer types → a chart frame we offer.
// Safe for the browser: no I/O. Accepts 15, 15m, 1h, 4H, 1D, D, 1W, W, 1M, M (capital M = months, small m = minutes)
// and plain minutes that equal a frame (60 → 1h). Anything else, or a frame the chart does not have, is null.
import { FRAMES, MONTH } from '@helogen/market/frames';

export type IntervalUnit = 'minute' | 'hour' | 'day' | 'week' | 'month';
const UNIT_MIN: Record<string, number> = { m: 1, h: 60, H: 60, d: 1_440, D: 1_440, w: 10_080, W: 10_080, M: MONTH };
const SHAPE = /^(\d{1,4})?([mhHdDwWM])?$/;

/** The frame (minutes; months as 43,200 × k) the text names, or null. */
export function parseInterval(text: string): number | null {
  const s = text.trim();
  if (!s || s.length > 6) return null;
  const m = SHAPE.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const n = m[1] ? Number(m[1]) : 1;
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  const tf = n * (m[2] ? UNIT_MIN[m[2]]! : 1);
  return FRAMES.includes(tf) ? tf : null;
}

/** "15 minutes", "1 day" … as a count and a unit, for the line under the box. */
export function describeInterval(tf: number): { n: number; unit: IntervalUnit } {
  if (tf >= MONTH && tf % MONTH === 0) return { n: tf / MONTH, unit: 'month' };
  if (tf >= 10_080 && tf % 10_080 === 0) return { n: tf / 10_080, unit: 'week' };
  if (tf >= 1_440 && tf % 1_440 === 0) return { n: tf / 1_440, unit: 'day' };
  if (tf >= 60 && tf % 60 === 0) return { n: tf / 60, unit: 'hour' };
  return { n: tf, unit: 'minute' };
}

/** A key that opens the box when typed on the chart (a digit, as in TradingView). */
export const opensInterval = (key: string) => /^[0-9]$/.test(key);
