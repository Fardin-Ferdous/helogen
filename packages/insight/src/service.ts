/**
 * InsightService: what the Analytics pages call.
 *
 * One cache per feed for the whole server, so customer traffic never reaches the provider:
 *  - fresh for a few minutes ("live"), then refreshed by the next viewer (one call, shared);
 *  - if the provider fails, the last good content is shown marked "stale" for up to 24 hours;
 *  - with nothing usable at all the status is "down" and the page says so (never an error page);
 *  - a broken answer (not a list, or a list with nothing valid) counts as a failure and never replaces good content;
 *  - after 3 failures the circuit breaker stops calling for a while; failed attempts are spaced out.
 */
import { CircuitBreaker } from '@helogen/accounts';
import type { InsightProvider, Feed } from './providers.ts';
import { parseCalendar, parseViews, parseNews, SYMBOLS, IMPORTANCE, type CalendarEvent, type AnalystView, type NewsItem, type Importance, type Parsed } from './content.ts';

export type SourceStatus = 'live' | 'stale' | 'down';
export interface Snapshot<T> { status: SourceStatus; items: T[]; asOf: number | null; provider: string }

export interface CacheTimes { freshMs: number; maxStaleMs: number; retryMs: number }
export const DEFAULT_TIMES: Record<Feed, CacheTimes> = {
  calendar: { freshMs: 5 * 60_000, maxStaleMs: 24 * 3_600_000, retryMs: 30_000 },
  views: { freshMs: 10 * 60_000, maxStaleMs: 24 * 3_600_000, retryMs: 30_000 },
  news: { freshMs: 2 * 60_000, maxStaleMs: 24 * 3_600_000, retryMs: 30_000 },
};

class CachedFeed<T> {
  private good: { items: T[]; at: number } | null = null;
  private lastTry = -Infinity;
  private inflight: Promise<void> | null = null;
  private readonly breaker: CircuitBreaker;
  constructor(
    private readonly load: () => Promise<unknown>,
    private readonly parse: (raw: unknown, now: number) => Parsed<T> | null,
    private readonly times: CacheTimes,
    private readonly now: () => number,
    timeoutMs: number,
    private readonly onRejected: (n: number) => void,
  ) {
    this.breaker = new CircuitBreaker({ now, timeoutMs, threshold: 3, cooldownMs: 60_000 });
  }

  private async refresh(): Promise<void> {
    this.inflight ??= (async () => {
      this.lastTry = this.now();
      try {
        const parsed = await this.breaker.call(async () => {
          const raw = await this.load();
          const p = this.parse(raw, this.now());
          // Not a list, or a non-empty list with nothing valid in it: treat as a failure, keep the old content.
          if (!p || (p.items.length === 0 && p.rejected > 0)) throw new Error('unusable provider answer');
          return p;
        });
        if (parsed.rejected) this.onRejected(parsed.rejected);
        this.good = { items: parsed.items, at: this.now() };
      } catch { /* keep last good content; status shows stale/down */ }
      finally { this.inflight = null; }
    })();
    await this.inflight;
  }

  async get(provider: string): Promise<Snapshot<T>> {
    const now = this.now();
    const fresh = this.good && now - this.good.at < this.times.freshMs;
    if (!fresh && now - this.lastTry >= this.times.retryMs) await this.refresh();
    const t = this.now();
    if (!this.good || t - this.good.at > this.times.maxStaleMs) return { status: 'down', items: [], asOf: this.good?.at ?? null, provider };
    return { status: t - this.good.at < this.times.freshMs ? 'live' : 'stale', items: this.good.items, asOf: this.good.at, provider };
  }
}

/* ---------------- filters from the address bar ---------------- */
export type CalendarPeriod = 'today' | 'tomorrow' | 'week' | 'next_week' | 'yesterday';
export interface CalendarFilter { period: CalendarPeriod; importance: Importance[]; country: string | null }
export const CALENDAR_PERIODS: readonly CalendarPeriod[] = ['yesterday', 'today', 'tomorrow', 'week', 'next_week'];

/** Only known values pass; anything else falls back to the default. Never throws. */
export function parseCalendarFilter(q: Record<string, string | string[] | undefined>): CalendarFilter {
  const s = (k: string) => { const v = q[k]; return typeof v === 'string' ? v : Array.isArray(v) ? v[0] ?? '' : ''; };
  const period = (CALENDAR_PERIODS as readonly string[]).includes(s('period')) ? (s('period') as CalendarPeriod) : 'today';
  const imp = s('imp').split(',').filter((x): x is Importance => (IMPORTANCE as readonly string[]).includes(x));
  const country = /^[A-Z]{2}$/.test(s('country')) ? s('country') : null;
  return { period, importance: imp.length ? [...new Set(imp)] : [...IMPORTANCE], country };
}
export function parseSymbol(v: unknown): string | null {
  return typeof v === 'string' && SYMBOLS.includes(v) ? v : null;
}

/**
 * [from, to) for a calendar period, in the customer's local days (offsetMin = minutes ahead of UTC,
 * e.g. 360 for Dhaka), so "Today" matches the times on screen. Weeks start on Monday.
 */
export function periodRange(p: CalendarPeriod, now: number, offsetMin = 0): [number, number] {
  const D = 86_400_000;
  const off = Math.max(-14 * 60, Math.min(14 * 60, Math.trunc(offsetMin))) * 60_000;
  const day = Math.floor((now + off) / D) * D - off;
  const monday = day - ((new Date(day + off).getUTCDay() + 6) % 7) * D;
  switch (p) {
    case 'yesterday': return [day - D, day];
    case 'today': return [day, day + D];
    case 'tomorrow': return [day + D, day + 2 * D];
    case 'week': return [monday, monday + 7 * D];
    case 'next_week': return [monday + 7 * D, monday + 14 * D];
  }
}

export interface InsightConfig {
  provider: InsightProvider;
  /** Hosts that news links may point to (exact or parent domain). Empty = no links at all. */
  linkHosts: readonly string[];
  now?: () => number;
  timeoutMs?: number;
  times?: Partial<Record<Feed, Partial<CacheTimes>>>;
  /** Called with how many items a provider answer had that failed the checks (for monitoring). */
  onRejected?: (feed: Feed, n: number) => void;
}

export class InsightService {
  private readonly now: () => number;
  private readonly cal: CachedFeed<CalendarEvent>;
  private readonly vw: CachedFeed<AnalystView>;
  private readonly nw: CachedFeed<NewsItem>;
  constructor(private readonly cfg: InsightConfig) {
    this.now = cfg.now ?? Date.now;
    const t = (f: Feed): CacheTimes => ({ ...DEFAULT_TIMES[f], ...cfg.times?.[f] });
    const timeout = cfg.timeoutMs ?? 5_000;
    const rej = (f: Feed) => (n: number) => cfg.onRejected?.(f, n);
    this.cal = new CachedFeed(() => cfg.provider.fetch('calendar'), parseCalendar, t('calendar'), this.now, timeout, rej('calendar'));
    this.vw = new CachedFeed(() => cfg.provider.fetch('views'), parseViews, t('views'), this.now, timeout, rej('views'));
    this.nw = new CachedFeed(() => cfg.provider.fetch('news'), (raw, now) => parseNews(raw, now, cfg.linkHosts), t('news'), this.now, timeout, rej('news'));
  }

  /** Events in the chosen period, sorted by time; plus the countries present (for the filter list). */
  async calendar(f: CalendarFilter, offsetMin = 0): Promise<Snapshot<CalendarEvent> & { countries: string[] }> {
    const snap = await this.cal.get(this.cfg.provider.name);
    const [from, to] = periodRange(f.period, this.now(), offsetMin);
    const inPeriod = snap.items.filter((e) => { const t = Date.parse(e.time); return t >= from && t < to; });
    const countries = [...new Set(inPeriod.map((e) => e.country))].sort();
    const items = inPeriod.filter((e) => f.importance.includes(e.importance) && (!f.country || e.country === f.country)).sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
    return { ...snap, items, countries };
  }

  /** Newest view per instrument (or all views for one instrument). */
  async views(symbol: string | null): Promise<Snapshot<AnalystView>> {
    const snap = await this.vw.get(this.cfg.provider.name);
    const sorted = [...snap.items].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    if (symbol) return { ...snap, items: sorted.filter((v) => v.symbol === symbol) };
    const seen = new Set<string>();
    return { ...snap, items: sorted.filter((v) => (seen.has(v.symbol) ? false : (seen.add(v.symbol), true))) };
  }

  async news(symbol: string | null, limit = 50): Promise<Snapshot<NewsItem>> {
    const snap = await this.nw.get(this.cfg.provider.name);
    const items = snap.items.filter((n) => !symbol || n.symbols.includes(symbol)).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, Math.min(Math.max(limit, 1), 100));
    return { ...snap, items };
  }
}
