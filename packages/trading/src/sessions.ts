/**
 * Trading sessions and market holidays (platform brief Step 4). A market is open when the time (UTC) falls in one of
 * its weekly windows and the day is not a holiday for it. The symbol's own sessions win over its category's.
 * While a market is closed nobody can open, close or place orders on it, and the server does not fill pending orders
 * or run stop loss / take profit / stop-out on it (there is no tradable price).
 */
import type { Query } from '@helogen/identity';
import type { Category } from './contract.ts';

export const WEEK_MINUTES = 7 * 24 * 60;
export const CATEGORIES: readonly Category[] = ['crypto', 'forex', 'metals', 'energy', 'indices', 'stocks'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export type Window = [number, number];
export interface SessionRow { scope: string; windows: Window[] }
export interface HolidayRow { key: string; day: string; scope: string; name: string; active: boolean }

/** Minute of the week (UTC), Sunday 00:00 = 0. */
export const minuteOfWeek = (at: Date) => at.getUTCDay() * 1440 + at.getUTCHours() * 60 + at.getUTCMinutes();
export const inWindows = (w: readonly Window[], m: number) => w.some(([a, b]) => m >= a && m < b);

/** "Sun 22:00" ↔ 1320. */
export function weekText(m: number): string {
  const d = Math.floor(m / 1440) % 7, r = m % 1440;
  return m === WEEK_MINUTES ? 'Sun 00:00' : `${DAYS[d]} ${String(Math.floor(r / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`;
}
function parseWeekTime(s: string): number | null {
  const m = /^(sun|mon|tue|wed|thu|fri|sat)\s+([01]\d|2[0-3]):([0-5]\d)$/i.exec(s.trim());
  if (!m) return null;
  return DAYS.findIndex((d) => d.toLowerCase() === m[1]!.toLowerCase()) * 1440 + Number(m[2]) * 60 + Number(m[3]);
}
export const windowsText = (w: readonly Window[]) =>
  w.length === 1 && w[0]![0] === 0 && w[0]![1] === WEEK_MINUTES ? '24/7' : w.map(([a, b]) => `${weekText(a)} - ${weekText(b)}`).join('\n');

/**
 * Staff type one window per line, "Sun 22:00 - Fri 22:00" (UTC), or "24/7". A window may not wrap past Saturday night:
 * split it into two lines (Sat 22:00 - Sun 00:00 ends the week; Sun 00:00 starts it).
 */
export function parseWindows(text: string): Window[] | string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 1 && lines[0] === '24/7') return [[0, WEEK_MINUTES]];
  if (!lines.length) return 'Add at least one window, like: Sun 22:00 - Fri 22:00';
  if (lines.length > 50) return 'At most 50 windows.';
  const out: Window[] = [];
  for (const [i, line] of lines.entries()) {
    const parts = line.split(/\s+-\s+/);
    if (parts.length !== 2) return `Line ${i + 1}: write DAY HH:MM - DAY HH:MM, like Sun 22:00 - Fri 22:00 (UTC).`;
    const a = parseWeekTime(parts[0]!);
    let b = parseWeekTime(parts[1]!);
    if (a === null || b === null) return `Line ${i + 1}: use a day (Sun to Sat) and a 24-hour time, like Mon 08:00.`;
    if (b === 0) b = WEEK_MINUTES; // "... - Sun 00:00" = until the end of the week
    if (b <= a) return `Line ${i + 1}: the end must be after the start in the same week (Sun to Sat). Split it into two lines.`;
    out.push([a, b]);
  }
  out.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < out.length; i++) if (out[i]![0] < out[i - 1]![1]) return 'Two windows overlap. Merge them into one line.';
  return out;
}

export function cleanSession(raw: Record<string, unknown>, symbols: ReadonlySet<string>): SessionRow | string {
  const scope = String(raw.scope ?? '').trim();
  const s = (CATEGORIES as readonly string[]).includes(scope) ? scope : scope.toUpperCase();
  if (!(CATEGORIES as readonly string[]).includes(s) && !symbols.has(s)) return 'Pick a market category or a symbol from Markets.';
  const w = parseWindows(String(raw.windows ?? ''));
  return typeof w === 'string' ? w : { scope: s, windows: w };
}

export function cleanHoliday(raw: Record<string, unknown>, symbols: ReadonlySet<string>, today: string): HolidayRow | string {
  const day = String(raw.day ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return 'Pick a date like 2026-12-25.';
  if (day > '2100-12-31' || day < '2024-01-01') return 'Pick a date between 2024 and 2100.';
  const rawScope = String(raw.scope ?? '').trim();
  const scope = rawScope === 'all' || (CATEGORIES as readonly string[]).includes(rawScope) ? rawScope : rawScope.toUpperCase();
  if (scope !== 'all' && !(CATEGORIES as readonly string[]).includes(scope) && !symbols.has(scope)) return 'Pick all markets, a category or a symbol.';
  const name = String(raw.name ?? '').trim();
  if (name.length < 2 || name.length > 80) return 'Write the holiday name (2 to 80 characters).';
  const active = raw.active === undefined ? true : raw.active === true || raw.active === 'true' || raw.active === 'on';
  if (active && day < today) return 'This day has passed. Pick today or a later day.';
  return { key: `${day}:${scope}`, day, scope, name, active };
}

/* ------------------------------------------------------------------ */

const DEFAULT_SESSIONS: Record<string, Window[]> = { crypto: [[0, WEEK_MINUTES]] };

export class SessionBook {
  private sessions = new Map<string, Window[]>();
  private holidays: HolidayRow[] = [];
  private categories = new Map<string, Category>();
  private loadedAt = 0;
  constructor(private readonly query?: Query, private readonly ttlMs = 15_000, private readonly now: () => number = Date.now) {}

  async load(force = false): Promise<void> {
    if (!this.query || (!force && this.now() - this.loadedAt <= this.ttlMs)) return;
    const [s, h, c] = await Promise.all([
      this.query(`SELECT scope, windows FROM market_sessions`, []),
      this.query(`SELECT key, day::text AS day, scope, name, active FROM market_holidays WHERE day >= current_date - 1 OR NOT active ORDER BY day LIMIT 2000`, []),
      this.query(`SELECT symbol, category FROM market_symbols`, []),
    ]);
    this.sessions = new Map(s.map((r) => [String(r.scope), r.windows as Window[]]));
    this.holidays = h.map((r) => ({ key: String(r.key), day: String(r.day), scope: String(r.scope), name: String(r.name), active: Boolean(r.active) }));
    this.categories = new Map(c.map((r) => [String(r.symbol), r.category as Category]));
    this.loadedAt = this.now();
  }

  /** The weekly windows that apply to a symbol (its own, else its category's; no row = always open). */
  windowsFor(symbol: string, category?: Category): Window[] {
    const cat = category ?? this.categories.get(symbol);
    return this.sessions.get(symbol) ?? (cat ? this.sessions.get(cat) : undefined) ?? (cat ? DEFAULT_SESSIONS[cat] : undefined) ?? [[0, WEEK_MINUTES]];
  }
  holidayFor(symbol: string, at: Date, category?: Category): HolidayRow | undefined {
    const cat = category ?? this.categories.get(symbol);
    const day = at.toISOString().slice(0, 10);
    return this.holidays.find((h) => h.active && h.day === day && (h.scope === 'all' || h.scope === symbol || h.scope === cat));
  }
  /** Active holidays for a symbol between two UTC days (inclusive), for screens. */
  async holidaysFor(symbol: string, fromDay: string, toDay: string): Promise<{ day: string; name: string }[]> {
    await this.load();
    const cat = this.categories.get(symbol);
    return this.holidays.filter((h) => h.active && h.day >= fromDay && h.day <= toDay && (h.scope === 'all' || h.scope === symbol || h.scope === cat))
      .map((h) => ({ day: h.day, name: h.name }));
  }

  /** Is the market open now? Without a database every market is open (tests, memory build). */
  async isOpen(symbol: string, at = new Date(this.now())): Promise<boolean> {
    if (!this.query) return true;
    await this.load();
    return !this.holidayFor(symbol, at) && inWindows(this.windowsFor(symbol), minuteOfWeek(at));
  }

  async list(force = false) { await this.load(force); return { sessions: new Map(this.sessions), holidays: [...this.holidays] }; }

  async saveSession(r: SessionRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('sessions need the database');
    const upd = await this.query(`UPDATE market_sessions SET windows = $2::jsonb, request_id = $3 WHERE scope = $1 RETURNING scope`, [r.scope, JSON.stringify(r.windows), requestId]);
    if (!upd.length) await this.query(`INSERT INTO market_sessions (scope, windows, request_id) VALUES ($1, $2::jsonb, $3)`, [r.scope, JSON.stringify(r.windows), requestId]);
    this.loadedAt = 0;
  }
  async saveHoliday(h: HolidayRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('holidays need the database');
    const vals = [h.key, h.day, h.scope, h.name, h.active, requestId];
    const upd = await this.query(`UPDATE market_holidays SET day = $2::date, scope = $3, name = $4, active = $5, request_id = $6 WHERE key = $1 RETURNING key`, vals);
    if (!upd.length) await this.query(`INSERT INTO market_holidays (key, day, scope, name, active, request_id) VALUES ($1, $2::date, $3, $4, $5, $6)`, vals);
    this.loadedAt = 0;
  }
}

/** Admin-approved settings sections "market_sessions" and "market_holidays". */
export function sessionSections(book: SessionBook, symbols: () => Promise<string[]>, today: () => string = () => new Date().toISOString().slice(0, 10)) {
  return {
    market_sessions: {
      async clean(raw: Record<string, unknown>) {
        const r = cleanSession(raw, new Set(await symbols()));
        if (typeof r === 'string') return r;
        const { sessions } = await book.list(true);
        const before = sessions.get(r.scope);
        if (before && JSON.stringify(before) === JSON.stringify(r.windows)) return 'Nothing changed.';
        return { rows: [r as unknown as Record<string, unknown>], summary: `Trading hours ${r.scope} (UTC): ${before ? windowsText(before).replace(/\n/g, ', ') : 'category hours'} → ${windowsText(r.windows).replace(/\n/g, ', ')}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0] as unknown as SessionRow;
        await book.saveSession(r, requestId);
        return { session: r.scope };
      },
    },
    market_holidays: {
      async clean(raw: Record<string, unknown>) {
        const r = cleanHoliday(raw, new Set(await symbols()), today());
        if (typeof r === 'string') return r;
        const { holidays } = await book.list(true);
        const before = holidays.find((h) => h.key === r.key);
        if (before && JSON.stringify(before) === JSON.stringify(r)) return 'Nothing changed.';
        if (!before && !r.active) return 'This holiday does not exist.';
        return { rows: [r as unknown as Record<string, unknown>], summary: `Holiday ${r.day} (${r.scope}): ${r.name}${r.active ? ' — market closed all day (UTC)' : ' — removed'}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0] as unknown as HolidayRow;
        await book.saveHoliday(r, requestId);
        return { holiday: r.key, active: r.active };
      },
    },
  };
}
