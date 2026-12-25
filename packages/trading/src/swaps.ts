/**
 * Swap, the overnight fee (platform brief Step 5).
 *
 * At each daily rollover (22:00 UTC) every trade that was open before it is charged (or paid) a share of a yearly rate
 * on its value at the open price: value × rate × nights ÷ 365. The rate is set per category or per symbol (a symbol
 * row wins), separately for buy (long) and sell (short) trades. Some weekdays charge nothing (the weekend for forex)
 * and one weekday charges 3 nights to cover the weekend. Swap-free account types and customers pay nothing.
 *
 * The amount is added to the trade (positions.swap_minor) and recorded in position_swaps, once per trade per day. It
 * is part of the trade's floating result, and it reaches the balance through the ledger when the trade closes, with
 * the rest of the result. Rounding: a charge is rounded up (in the house's favour by at most one minor unit), a
 * credit is rounded down.
 */
import type { Query } from '@helogen/identity';
import { marginMinor, type Category, type Side, type Spec } from './contract.ts';
import { CATEGORIES } from './sessions.ts';

/** Daily rollover time, minutes after 00:00 UTC (22:00 UTC = 5 pm New York in winter). */
export const ROLLOVER_MINUTE = 22 * 60;
/** A rollover the servers did not see within this time is skipped (never charged late, e.g. after an outage). */
export const ROLLOVER_GRACE_MS = 2 * 3_600_000;
/** How far back unfinished rollover days are still worked on (a worker restart or a busy night). */
export const ROLLOVER_LOOKBACK_DAYS = 3;
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface SwapRate { longBp: number; shortBp: number; days: string; tripleDay: number | null }
export interface SwapRow { scope: string; long_bp: number; short_bp: number; days: string; triple_day: number | null }
export interface SwapFreeRow { key: string; active: boolean; note: string }

export const toRate = (r: SwapRow): SwapRate => ({ longBp: r.long_bp, shortBp: r.short_bp, days: r.days, tripleDay: r.triple_day });

/** Nights a rollover on this weekday charges (0 = none). */
export function nightsOn(rate: SwapRate, weekday: number): number {
  if (!rate.days.includes(String(weekday))) return 0;
  return rate.tripleDay === weekday ? 3 : 1;
}

/**
 * Swap for one rollover, in account minor units (negative = the customer pays). Value at the open price, in the account
 * currency (marginMinor at leverage 1), × rate (basis points a year) × nights ÷ 365.
 */
export function swapAmount(s: Spec, side: Side, volume: number, openPricePoints: number, rate: SwapRate, nights: number): bigint {
  const bp = side === 'buy' ? rate.longBp : rate.shortBp;
  if (!nights || !bp) return 0n;
  const value = marginMinor(s, volume, openPricePoints, 1);
  const num = value * BigInt(Math.abs(bp)) * BigInt(nights);
  const den = 10_000n * 365n;
  return bp < 0 ? -((num + den - 1n) / den) : num / den;
}

/** The latest rollover at or before `now`: its UTC date and instant. */
export function lastRollover(now: number): { day: string; at: number } {
  const d = new Date(now);
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + ROLLOVER_MINUTE * 60_000;
  if (at > now) at -= 86_400_000;
  return { day: new Date(at).toISOString().slice(0, 10), at };
}
export const rolloverAt = (day: string) => Date.parse(`${day}T00:00:00Z`) + ROLLOVER_MINUTE * 60_000;

/* ------------------------------------------------------------------ */
/* Staff input                                                          */
/* ------------------------------------------------------------------ */

/** "-3.00" (percent a year) → -300 basis points. */
function percentToBp(v: unknown): number | null {
  const m = /^([+-]?)(\d{1,3})(?:\.(\d{1,2}))?$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const n = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0') || '0');
  if (n > 10_000) return null;
  return m[1] === '-' ? -n : n;
}
export const bpText = (bp: number) => `${bp < 0 ? '-' : ''}${(Math.abs(bp) / 100).toFixed(2)}`;
export const daysText = (days: string) => (days === '0123456' ? 'Every day' : days === '12345' ? 'Mon to Fri' : [...days].map((d) => DAY_NAMES[Number(d)]).join(', '));

export function cleanSwap(raw: Record<string, unknown>, symbols: ReadonlySet<string>): SwapRow | string {
  const s0 = String(raw.scope ?? '').trim();
  const scope = (CATEGORIES as readonly string[]).includes(s0) ? s0 : s0.toUpperCase();
  if (!(CATEGORIES as readonly string[]).includes(scope) && !symbols.has(scope)) return 'Pick a market category or a symbol from Markets.';
  const long = percentToBp(raw.long), short = percentToBp(raw.short);
  if (long === null || short === null) return 'Rates are percent a year from -100.00 to 100.00, like -3.00 (minus = the customer pays).';
  const picked = Array.isArray(raw.days) ? raw.days.map(String) : String(raw.days ?? '').split(/[\s,]+/);
  const set = new Set<number>();
  for (const d of picked.filter(Boolean)) {
    const i = /^[0-6]$/.test(d) ? Number(d) : DAY_NAMES.findIndex((n) => n.toLowerCase() === d.toLowerCase());
    if (i < 0) return 'Pick the days with a rollover (Sun to Sat).';
    set.add(i);
  }
  if (!set.size) return 'Pick at least one day with a rollover.';
  const days = [...set].sort().join('');
  const t = String(raw.tripleDay ?? '').trim();
  const triple = t === '' || t === 'none' ? null : /^[0-6]$/.test(t) ? Number(t) : NaN;
  if (Number.isNaN(triple)) return 'Pick the triple-swap day, or none.';
  if (triple !== null && !set.has(triple)) return 'The triple-swap day must be one of the rollover days.';
  return { scope, long_bp: long, short_bp: short, days, triple_day: triple };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function cleanSwapFree(raw: Record<string, unknown>, typeIds: ReadonlySet<string>): SwapFreeRow | string {
  const kind = String(raw.kind ?? '').trim();
  const id = String(raw.id ?? '').trim().toLowerCase();
  let key: string;
  if (kind === 'type') {
    if (!typeIds.has(id)) return 'Pick an account type from the list.';
    key = `type:${id}`;
  } else if (kind === 'user') {
    if (!UUID.test(id)) return 'Paste the customer ID (from the Customers page).';
    key = `user:${id}`;
  } else return 'Choose an account type or a customer.';
  const note = String(raw.note ?? '').trim();
  if (note.length > 200) return 'Keep the note under 200 characters.';
  const active = raw.active === undefined ? true : raw.active === true || raw.active === 'true' || raw.active === 'on';
  return { key, active, note };
}

/* ------------------------------------------------------------------ */
/* Loading and saving                                                   */
/* ------------------------------------------------------------------ */

const toSwapRow = (r: Record<string, unknown>): SwapRow => ({
  scope: String(r.scope), long_bp: Number(r.long_bp), short_bp: Number(r.short_bp), days: String(r.days), triple_day: r.triple_day === null ? null : Number(r.triple_day),
});

/** Rates and swap-free rows, cached for a short time. Without a database nobody pays swap. */
export class SwapBook {
  private rates = new Map<string, SwapRow>();
  private free = new Map<string, SwapFreeRow>();
  private categories = new Map<string, Category>();
  private loadedAt = 0;
  constructor(private readonly query?: Query, private readonly ttlMs = 15_000, private readonly now: () => number = Date.now) {}

  get enabled() { return Boolean(this.query); }

  async load(force = false): Promise<void> {
    if (!this.query || (!force && this.now() - this.loadedAt <= this.ttlMs)) return;
    const [s, f, c] = await Promise.all([
      this.query(`SELECT scope, long_bp, short_bp, days, triple_day FROM symbol_swaps`, []),
      this.query(`SELECT key, active, note FROM swap_free WHERE key LIKE 'type:%' OR active`, []),
      this.query(`SELECT symbol, category FROM market_symbols`, []),
    ]);
    this.rates = new Map(s.map((r) => [String(r.scope), toSwapRow(r)]));
    this.free = new Map(f.map((r) => [String(r.key), { key: String(r.key), active: Boolean(r.active), note: String(r.note ?? '') }]));
    this.categories = new Map(c.map((r) => [String(r.symbol), r.category as Category]));
    this.loadedAt = this.now();
  }

  /** The rate for a symbol: its own row, else its category's. null = no swap. */
  async rateFor(symbol: string): Promise<SwapRate | null> {
    await this.load();
    const cat = this.categories.get(symbol);
    const r = this.rates.get(symbol) ?? (cat ? this.rates.get(cat) : undefined);
    return r ? toRate(r) : null;
  }
  /** Swap-free when the customer or the account type has an active row. */
  async isSwapFree(userId: string, typeId: string | null | undefined): Promise<boolean> {
    if (!this.query) return true;
    await this.load();
    return Boolean(this.free.get(`user:${userId}`)?.active || (typeId && this.free.get(`type:${typeId}`)?.active));
  }

  async list(force = false) {
    await this.load(force);
    const free = this.query ? (await this.query(`SELECT key, active, note FROM swap_free ORDER BY key`, [])).map((r) => ({ key: String(r.key), active: Boolean(r.active), note: String(r.note ?? '') })) : [];
    return { rates: new Map(this.rates), free };
  }

  async saveRate(r: SwapRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('swaps need the database');
    const v = [r.scope, r.long_bp, r.short_bp, r.days, r.triple_day, requestId];
    const upd = await this.query(`UPDATE symbol_swaps SET long_bp = $2, short_bp = $3, days = $4, triple_day = $5, request_id = $6 WHERE scope = $1 RETURNING scope`, v);
    if (!upd.length) await this.query(`INSERT INTO symbol_swaps (scope, long_bp, short_bp, days, triple_day, request_id) VALUES ($1, $2, $3, $4, $5, $6)`, v);
    this.loadedAt = 0;
  }
  async saveFree(f: SwapFreeRow, requestId: string): Promise<void> {
    if (!this.query) throw new Error('swaps need the database');
    const v = [f.key, f.active, f.note, requestId];
    const upd = await this.query(`UPDATE swap_free SET active = $2, note = $3, request_id = $4 WHERE key = $1 RETURNING key`, v);
    if (!upd.length) await this.query(`INSERT INTO swap_free (key, active, note, request_id) VALUES ($1, $2, $3, $4)`, v);
    this.loadedAt = 0;
  }
}

/** Admin-approved settings sections "symbol_swaps" and "swap_free". */
export function swapSections(book: SwapBook, symbols: () => Promise<string[]>, typeIds: () => Promise<string[]>, customerExists: (id: string) => Promise<boolean>) {
  const rateText = (r: SwapRow) => `buy ${bpText(r.long_bp)}%, sell ${bpText(r.short_bp)}% a year, ${daysText(r.days)}${r.triple_day === null ? '' : `, 3 nights on ${DAY_NAMES[r.triple_day]}`}`;
  return {
    symbol_swaps: {
      async clean(raw: Record<string, unknown>) {
        const r = cleanSwap(raw, new Set(await symbols()));
        if (typeof r === 'string') return r;
        const before = (await book.list(true)).rates.get(r.scope);
        if (before && JSON.stringify(before) === JSON.stringify(r)) return 'Nothing changed.';
        return { rows: [r as unknown as Record<string, unknown>], summary: `Swap ${r.scope}: ${before ? rateText(before) : 'category rate'} → ${rateText(r)}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0] as unknown as SwapRow;
        await book.saveRate(r, requestId);
        return { swap: r.scope };
      },
    },
    swap_free: {
      async clean(raw: Record<string, unknown>) {
        const r = cleanSwapFree(raw, new Set(await typeIds()));
        if (typeof r === 'string') return r;
        if (r.key.startsWith('user:') && !(await customerExists(r.key.slice(5)))) return 'No customer has this ID.';
        const before = (await book.list(true)).free.find((f) => f.key === r.key);
        if (before && before.active === r.active && before.note === r.note) return 'Nothing changed.';
        if (!before && !r.active) return 'This is not swap-free now.';
        const who = r.key.startsWith('type:') ? `account type ${r.key.slice(5)}` : `customer ${r.key.slice(5, 13)}…`;
        return { rows: [r as unknown as Record<string, unknown>], summary: `Swap-free ${who}: ${r.active ? 'on' : 'off'}${r.note ? ` (${r.note})` : ''}` };
      },
      async apply(rows: Record<string, unknown>[], requestId: string) {
        const r = rows[0] as unknown as SwapFreeRow;
        await book.saveFree(r, requestId);
        return { swapFree: r.key };
      },
    },
  };
}
