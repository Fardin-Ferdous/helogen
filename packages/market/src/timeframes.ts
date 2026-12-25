/**
 * Chart time frames shared by every Helogen chart (home page market view and the trading terminal).
 *
 * All bars are in UTC. 1m to 1D start on whole multiples of their length (4h at 00, 04, 08 ... UTC; 1D at midnight
 * UTC); 1W starts on Monday 00:00 UTC; 1M on the first day of the month. These are the same rules the data sources use
 * (SiftingIO: "1d is a UTC calendar day, 1w is Monday-aligned, 1mo is a calendar month"; Binance klines: the same).
 *
 * Bars carry the source's own numbers. Nothing here invents a price: a live price only updates the bar its time falls
 * in, or starts the next one; a price older than the newest bar is ignored.
 */
export const TIMEFRAMES = ['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1M'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const isTimeframe = (v: unknown): v is Timeframe => typeof v === 'string' && (TIMEFRAMES as readonly string[]).includes(v);

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Nominal length in minutes (a month counts as 30 days: only used for spacing and refresh times). */
export const TF_MINUTES: Record<Timeframe, number> = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240, '1D': 1440, '1W': 10_080, '1M': 43_200 };
export const tfMs = (tf: Timeframe): number => TF_MINUTES[tf] * MIN;

export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }

/** Start of the bar that time `t` (ms) falls in. */
export function bucketStart(tf: Timeframe, t: number): number {
  if (tf === '1M') { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  if (tf === '1W') { const day = Math.floor(t / DAY); return (day - ((day + 3) % 7)) * DAY; } // 1970-01-05 was a Monday
  const ms = tfMs(tf);
  return Math.floor(t / ms) * ms;
}

/** A bar whose numbers make sense: finite, positive, low ≤ open/close ≤ high. */
export function isBar(b: Bar): boolean {
  return [b.t, b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) && b.t > 0 && b.l > 0 && b.v >= 0
    && b.l <= Math.min(b.o, b.c) && b.h >= Math.max(b.o, b.c);
}

/** Bars of a shorter frame grouped into `tf` (oldest first in, oldest first out). Used for 4h from 1h. */
export function aggregate(bars: readonly Bar[], tf: Timeframe): Bar[] {
  const out: Bar[] = [];
  for (const b of bars) {
    const t = bucketStart(tf, b.t);
    const last = out[out.length - 1];
    if (last && last.t === t) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v; }
    else if (!last || t > last.t) out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
  }
  return out;
}

/**
 * A live price applied to a series (in place): updates the newest bar, or starts the next one. Ignored when the series
 * is empty (history comes first), when the price is not a positive number, or when its time is before the newest bar.
 * Returns true when something changed. `cap` keeps the series from growing without end.
 */
export function applyPrice(series: Bar[], tf: Timeframe, price: number, t: number, cap = 2_000): boolean {
  const last = series[series.length - 1];
  if (!last || !Number.isFinite(price) || price <= 0 || !Number.isFinite(t)) return false;
  const b = bucketStart(tf, t);
  if (b < last.t) return false;
  if (b === last.t) {
    if (price === last.c && price <= last.h && price >= last.l) return false;
    last.h = Math.max(last.h, price); last.l = Math.min(last.l, price); last.c = price;
    return true;
  }
  series.push({ t: b, o: price, h: price, l: price, c: price, v: 0 });
  if (series.length > cap) series.splice(0, series.length - cap);
  return true;
}

/** Newer bars laid over a series by bar time (in place): same time replaces, newer is appended. */
export function mergeBars(series: Bar[], fresh: readonly Bar[], cap = 2_000): void {
  for (const b of fresh) {
    const last = series[series.length - 1];
    if (!last || b.t > last.t) series.push({ ...b });
    else if (b.t === last.t) series[series.length - 1] = { ...b };
    else {
      const i = series.findIndex((x) => x.t === b.t);
      if (i >= 0) series[i] = { ...b };
    }
  }
  if (series.length > cap) series.splice(0, series.length - cap);
}

/* ------------------------------- Market hours ------------------------------- */
export type Session = 'fx' | 'us_stocks' | 'always';
const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
function nyParts(t: number): { dow: number; min: number } {
  const p = Object.fromEntries(NY.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(String(p.weekday));
  return { dow, min: Number(p.hour) * 60 + Number(p.minute) };
}
/**
 * Is the market open at time `t`? Forex, metals and energy: Sunday 17:00 to Friday 17:00 New York time (the usual
 * over-the-counter week; daily pauses and holidays are not modelled). US stocks: Monday to Friday 09:30 to 16:00 New York
 * (regular session; exchange holidays are not modelled). Crypto: always.
 */
export function marketOpen(session: Session, t: number): boolean {
  if (session === 'always') return true;
  const { dow, min } = nyParts(t);
  if (session === 'fx') {
    if (dow === 6) return false;
    if (dow === 5) return min < 17 * 60;
    if (dow === 0) return min >= 17 * 60;
    return true;
  }
  return dow >= 1 && dow <= 5 && min >= 9 * 60 + 30 && min < 16 * 60;
}
