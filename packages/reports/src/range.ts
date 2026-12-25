/**
 * Report ranges: whole UTC days, both ends included. Default the last 30 days; at most 366 days; a reversed range is
 * swapped; anything malformed falls back to the default. The previous period is the same number of days just before.
 */
export const MAX_DAYS = 366;
export interface DayRange { from: string; to: string; days: number }

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v);
export const validDay = (s: string) => DAY.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const plus = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const span = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

export function cleanRange(i: { from?: unknown; to?: unknown }, now = new Date()): DayRange {
  const today = now.toISOString().slice(0, 10);
  const def = { from: plus(today, -29), to: today, days: 30 };
  let from = String(one(i.from) ?? '').trim(), to = String(one(i.to) ?? '').trim();
  if (!validDay(from) || !validDay(to)) {
    if (!from && !to) return def;
    if (!validDay(from) && !validDay(to)) return def;
    if (!validDay(from)) from = plus(to, -29);
    if (!validDay(to)) to = from > today ? from : today;
  }
  if (from > to) [from, to] = [to, from];
  const days = span(from, to);
  return days > MAX_DAYS ? def : { from, to, days };
}

/** The same number of days just before the range. */
export function previousRange(r: DayRange): DayRange {
  return { from: plus(r.from, -r.days), to: plus(r.from, -1), days: r.days };
}
