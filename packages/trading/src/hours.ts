/**
 * Market hours maths for screens (terminal session shading, "opens in 4h 50m"). Pure and safe for the browser:
 * no database, no Node APIs. The server's SessionBook decides whether an order may trade; this only explains it.
 *
 * Windows are weekly UTC minute ranges [start, end) with Sunday 00:00 = 0 (same as sessions.ts). Holidays are UTC
 * calendar days ("2026-12-25") on which the market is closed all day.
 */
export const WEEK_MIN = 7 * 24 * 60;
const MIN = 60_000;
const DAY = 1_440 * MIN;

export type HourWindow = readonly [number, number];
export interface MarketHours {
  /** false = trading hours are switched off on the server: the market counts as always open. */
  on: boolean;
  windows: readonly HourWindow[];
  /** Holiday days (UTC) that apply to this symbol, with their names. */
  holidays: readonly { day: string; name: string }[];
}

const weekMinute = (t: number) => { const d = new Date(t); return d.getUTCDay() * 1440 + d.getUTCHours() * 60 + d.getUTCMinutes(); };
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const inside = (w: readonly HourWindow[], m: number) => w.some(([a, b]) => m >= a && m < b);

/** Is the market open at time t (ms)? */
export function openAt(h: MarketHours, t: number): boolean {
  if (!h.on) return true;
  if (h.holidays.some((x) => x.day === dayOf(t))) return false;
  return inside(h.windows, weekMinute(t));
}

/** The holiday (if any) that closes the market on t's UTC day. */
export function holidayAt(h: MarketHours, t: number): { day: string; name: string } | null {
  if (!h.on) return null;
  return h.holidays.find((x) => x.day === dayOf(t)) ?? null;
}

/**
 * The next time (ms, whole minute) at or after `t` when the open/closed state changes, looking at most `maxDays`
 * ahead. null = it never changes in that time (always open, or closed for the whole span).
 */
export function nextChange(h: MarketHours, t: number, maxDays = 14): number | null {
  if (!h.on) return null;
  const now = openAt(h, t);
  // Candidate moments: every window edge and every UTC midnight in the span. Check them in order.
  const start = Math.floor(t / MIN) * MIN;
  const end = start + maxDays * DAY;
  const weekStart = start - weekMinute(start) * MIN;
  const marks = new Set<number>();
  for (let w = weekStart; w <= end; w += WEEK_MIN * MIN) {
    for (const [a, b] of h.windows) { marks.add(w + a * MIN); marks.add(w + b * MIN); }
  }
  for (let d = Math.floor(start / DAY) * DAY; d <= end; d += DAY) marks.add(d);
  const sorted = [...marks].filter((m) => m > t && m <= end).sort((x, y) => x - y);
  for (const m of sorted) if (openAt(h, m) !== now) return m;
  return null;
}

/** Closed spans [from, to) inside [from, to]; merged, in time order. At most `cap` spans. */
export function closedSpans(h: MarketHours, from: number, to: number, cap = 200): [number, number][] {
  if (!h.on || !(to > from)) return [];
  const out: [number, number][] = [];
  let t = from;
  let open = openAt(h, t);
  let guard = 0;
  while (t < to && guard++ < cap * 2 + 4) {
    const n = nextChange(h, t, Math.max(1, Math.ceil((to - t) / DAY) + 1));
    const stop = n === null || n > to ? to : n;
    if (!open) out.push([t, stop]);
    if (stop >= to || out.length >= cap) break;
    t = stop;
    open = !open;
  }
  return out;
}

/** "04h 50m" (or "2d 03h") until `to`. */
export function untilText(now: number, to: number): string {
  const m = Math.max(0, Math.ceil((to - now) / MIN));
  const d = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60), mm = m % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return d > 0 ? `${d}d ${p(hh)}h` : `${p(hh)}h ${p(mm)}m`;
}

/** Checks a MarketHours object that came over the network (browser side). Anything odd = null. */
export function isMarketHours(v: unknown): v is MarketHours {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (typeof o.on !== 'boolean' || !Array.isArray(o.windows) || !Array.isArray(o.holidays)) return false;
  if (o.windows.length > 50 || o.holidays.length > 400) return false;
  const okW = o.windows.every((w) => Array.isArray(w) && w.length === 2 && w.every((x) => Number.isInteger(x) && x >= 0 && x <= WEEK_MIN) && w[0] < w[1]);
  const okH = o.holidays.every((x) => !!x && typeof x === 'object' && typeof (x as { day?: unknown }).day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test((x as { day: string }).day)
    && typeof (x as { name?: unknown }).name === 'string' && (x as { name: string }).name.length <= 80);
  return okW && okH;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const weekText = (m: number) => {
  if (m >= WEEK_MIN) return 'Sun 00:00';
  const d = Math.floor(m / 1440), r = m % 1440;
  return `${DAYS[d]} ${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
};
/** One line per window, "Sun 22:00 – Fri 21:00" (UTC); ['24/7'] when always open. */
export function windowsLabel(w: readonly HourWindow[]): string[] {
  if (!w.length || (w.length === 1 && w[0]![0] === 0 && w[0]![1] === WEEK_MIN)) return ['24/7'];
  return w.map(([a, b]) => `${weekText(a)} – ${weekText(b)}`);
}
