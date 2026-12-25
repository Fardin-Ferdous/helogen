// Chart history (migration 0051): one-minute bars of the customer bid, recorded by the trade worker from the live
// feed and read by the terminal's chart. Display only: nothing that moves money or checks margin reads these bars.
import type { Candle } from './feed.ts';

type Query = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;
export interface StoredBars { symbol: string; digits: number; candles: Candle[] }

const MINUTE = 60_000;
const SYMBOL = /^[A-Z0-9.]{3,16}$/;
/** Frames the server groups (shorter ones are grouped in the browser from one-minute bars). */
export const GROUPS: readonly number[] = [60, 240, 1_440];
const okBar = (b: Candle) => Number.isSafeInteger(b.t) && b.t % MINUTE === 0 && [b.o, b.h, b.l, b.c].every((x) => Number.isSafeInteger(x) && x > 0)
  && b.l <= b.o && b.l <= b.c && b.h >= b.o && b.h >= b.c;

export class BarStore {
  constructor(private readonly q: Query) {}

  /**
   * Saves bars (a later write of the same minute widens high and low and takes the newer close; the open stays).
   * Bars with another digits value than the stored one are ignored. Returns how many rows were written.
   */
  async record(list: readonly StoredBars[]): Promise<number> {
    const sym: string[] = [], t: string[] = [], dg: number[] = [], o: string[] = [], h: string[] = [], l: string[] = [], c: string[] = [];
    for (const s of list) {
      if (!SYMBOL.test(s.symbol) || !Number.isInteger(s.digits) || s.digits < 0 || s.digits > 8) continue;
      for (const b of s.candles) {
        if (!okBar(b)) continue;
        sym.push(s.symbol); t.push(new Date(b.t).toISOString()); dg.push(s.digits);
        o.push(String(b.o)); h.push(String(b.h)); l.push(String(b.l)); c.push(String(b.c));
      }
    }
    if (!sym.length) return 0;
    const r = await this.q(
      `INSERT INTO market_bars (symbol, t, digits, o, h, l, c)
       SELECT x.symbol, x.t, x.digits, x.o, x.h, x.l, x.c
       FROM unnest($1::text[], $2::timestamptz[], $3::smallint[], $4::bigint[], $5::bigint[], $6::bigint[], $7::bigint[]) AS x(symbol, t, digits, o, h, l, c)
       WHERE EXISTS (SELECT 1 FROM market_symbols m WHERE m.symbol = x.symbol)
       ON CONFLICT (symbol, t) DO UPDATE SET h = GREATEST(market_bars.h, EXCLUDED.h), l = LEAST(market_bars.l, EXCLUDED.l), c = EXCLUDED.c
       WHERE market_bars.digits = EXCLUDED.digits
       RETURNING 1`, [sym, t, dg, o, h, l, c]);
    return r.length;
  }

  /** Bars of one symbol from `sinceMs` on (at most `limit`, the newest), oldest first, in the given digits only. */
  async recent(symbol: string, digits: number, sinceMs: number, limit = 1_440): Promise<Candle[]> {
    if (!SYMBOL.test(symbol) || !Number.isFinite(sinceMs)) return [];
    const rows = await this.q(
      `SELECT * FROM (SELECT (extract(epoch FROM t) * 1000)::bigint AS t, o, h, l, c FROM market_bars
         WHERE symbol = $1 AND digits = $2 AND t >= to_timestamp($3::double precision / 1000) ORDER BY t DESC LIMIT $4) x ORDER BY t`,
      [symbol, digits, Math.max(0, Math.floor(sinceMs)), Math.max(1, Math.min(5_000, Math.floor(limit)))]);
    return rows.map((r) => ({ t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c) }));
  }

  /**
   * Bars of one symbol grouped into `minutes` (60, 240 or 1,440; UTC buckets from the Unix epoch) from `sinceMs` on, the
   * newest `limit`, oldest first: first open, highest high, lowest low, last close of each bucket. Only whole saved
   * minutes are used, so a group is never made up.
   */
  async grouped(symbol: string, digits: number, sinceMs: number, minutes: number, limit = 500): Promise<Candle[]> {
    if (!SYMBOL.test(symbol) || !Number.isFinite(sinceMs) || !GROUPS.includes(minutes)) return [];
    const rows = await this.q(
      `SELECT * FROM (
         SELECT (extract(epoch FROM b) * 1000)::bigint AS t, (array_agg(o ORDER BY t))[1] AS o, max(h) AS h, min(l) AS l,
                (array_agg(c ORDER BY t DESC))[1] AS c
         FROM (SELECT date_bin(make_interval(mins => $5), t, to_timestamp(0)) AS b, t, o, h, l, c FROM market_bars
               WHERE symbol = $1 AND digits = $2 AND t >= date_bin(make_interval(mins => $5), to_timestamp($3::double precision / 1000), to_timestamp(0))) x
         GROUP BY b ORDER BY b DESC LIMIT $4) y ORDER BY t`,
      [symbol, digits, Math.max(0, Math.floor(sinceMs)), Math.max(1, Math.min(2_000, Math.floor(limit))), minutes]);
    return rows.map((r) => ({ t: Number(r.t), o: Number(r.o), h: Number(r.h), l: Number(r.l), c: Number(r.c) }));
  }

  /**
   * Closing prices of many symbols from `sinceMs` on, in one query (the Markets page's small live charts), oldest
   * first. Only well-formed symbols are asked; at most 50 symbols and 2 hours.
   */
  async closes(symbols: readonly string[], sinceMs: number): Promise<Map<string, { t: number; c: number; digits: number }[]>> {
    const list = [...new Set(symbols.filter((s) => SYMBOL.test(s)))].slice(0, 50);
    const out = new Map<string, { t: number; c: number; digits: number }[]>();
    if (!list.length || !Number.isFinite(sinceMs)) return out;
    const since = Math.max(Date.now() - 2 * 3_600_000, Math.floor(sinceMs));
    const rows = await this.q(
      `SELECT symbol, (extract(epoch FROM t) * 1000)::bigint AS t, c, digits FROM market_bars
       WHERE symbol = ANY($1::text[]) AND t >= to_timestamp($2::double precision / 1000) ORDER BY symbol, t`, [list, since]);
    for (const r of rows) {
      const k = String(r.symbol);
      if (!out.has(k)) out.set(k, []);
      out.get(k)!.push({ t: Number(r.t), c: Number(r.c), digits: Number(r.digits) });
    }
    return out;
  }

  /**
   * Today's path of many symbols in one query (the Markets page's daily change and day chart): from `dayStartMs` on, the
   * one-minute bars grouped into `minutes` buckets (5, 10, 15 or 30), with the first open and last close of each,
   * oldest first. `open` is the day's first open, but only when the first saved bar is within `minutes` of the day's
   * start; otherwise the day open is unknown (null) and no daily change may be claimed. At most 50 symbols, 1 day.
   */
  async daySeries(symbols: readonly string[], dayStartMs: number, minutes = 15): Promise<Map<string, { digits: number; open: number | null; closes: number[] }>> {
    const list = [...new Set(symbols.filter((s) => SYMBOL.test(s)))].slice(0, 50);
    const out = new Map<string, { digits: number; open: number | null; closes: number[] }>();
    const bucket = [5, 10, 15, 30].includes(minutes) ? minutes : 15;
    if (!list.length || !Number.isFinite(dayStartMs)) return out;
    const start = Math.max(Date.now() - 86_400_000, Math.floor(dayStartMs));
    const rows = await this.q(
      `SELECT symbol, digits, (extract(epoch FROM b) * 1000)::bigint AS b, (extract(epoch FROM min(t)) * 1000)::bigint AS first,
              (array_agg(o ORDER BY t))[1] AS o, (array_agg(c ORDER BY t DESC))[1] AS c
       FROM (SELECT symbol, digits, date_bin(make_interval(mins => $3), t, to_timestamp(0)) AS b, t, o, c FROM market_bars
             WHERE symbol = ANY($1::text[]) AND t >= to_timestamp($2::double precision / 1000)) x
       GROUP BY symbol, digits, b ORDER BY symbol, b`, [list, start, bucket]);
    for (const r of rows) {
      const k = String(r.symbol);
      const digits = Number(r.digits);
      let cur = out.get(k);
      // A symbol whose digits changed today: keep only the newest digits (older bars are another price scale).
      if (cur && cur.digits !== digits) { out.delete(k); cur = undefined; }
      if (!cur) {
        const first = Number(r.first);
        cur = { digits, open: first - start <= bucket * 60_000 && Number(r.o) > 0 ? Number(r.o) : null, closes: [] };
        out.set(k, cur);
      }
      const c = Number(r.c);
      if (Number.isFinite(c) && c > 0) cur.closes.push(c);
    }
    return out;
  }

  /** Removes bars older than `days`. */
  async prune(days = 14): Promise<number> {
    const r = await this.q(`DELETE FROM market_bars WHERE t < now() - make_interval(days => $1) RETURNING 1`, [Math.max(1, Math.floor(days))]);
    return r.length;
  }
}

/** One-minute bars grouped into `minutes` (UTC buckets from the Unix epoch): first open, high, low, last close. */
export function groupCandles(bars: readonly Candle[], minutes: number): Candle[] {
  if (minutes <= 1) return bars.map((b) => ({ ...b }));
  const ms = minutes * MINUTE;
  const out: Candle[] = [];
  for (const b of [...bars].sort((x, y) => x.t - y.t)) {
    const t = Math.floor(b.t / ms) * ms;
    const last = out[out.length - 1];
    if (last && last.t === t) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; }
    else out.push({ t, o: b.o, h: b.h, l: b.l, c: b.c });
  }
  return out;
}

/**
 * Stored bars plus this process's own bars of the same symbol. For a minute both have, the stored open is kept (the
 * worker watched the whole minute), high and low are widened and this process's close wins (it is the freshest).
 */
export function combineBars(stored: readonly Candle[], mine: readonly Candle[]): Candle[] {
  const by = new Map<number, Candle>();
  for (const b of stored) by.set(b.t, { ...b });
  for (const b of mine) {
    const s = by.get(b.t);
    by.set(b.t, s ? { t: b.t, o: s.o, h: Math.max(s.h, b.h), l: Math.min(s.l, b.l), c: b.c } : { ...b });
  }
  return [...by.values()].sort((a, b) => a.t - b.t);
}
