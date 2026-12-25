// "Most traded" on the Markets page (owner, 2026-12-13): which markets Helogen customers traded most, by closed lots
// over the last `days` days. Only totals per market leave the database: no account, person or single deal.
import type { Query } from '@helogen/identity';

const SYMBOL = /^[A-Z0-9.]{3,16}$/;

export interface Popular { symbol: string; centilots: number }

/** Markets by closed volume over the last `days` (1 to 90) days, biggest first, at most `limit` (1 to 50). */
export async function mostTraded(q: Query, days = 30, limit = 20): Promise<Popular[]> {
  const d = Math.max(1, Math.min(90, Math.floor(Number.isFinite(days) ? days : 30)));
  const n = Math.max(1, Math.min(50, Math.floor(Number.isFinite(limit) ? limit : 20)));
  const rows = await q(
    `SELECT symbol, sum(volume_centilots)::bigint AS v FROM trade_deals
     WHERE closed_at >= now() - make_interval(days => $1) GROUP BY symbol ORDER BY v DESC, symbol LIMIT $2`, [d, n]);
  return rows
    .map((r) => ({ symbol: String(r.symbol), centilots: Number(r.v) }))
    .filter((r) => SYMBOL.test(r.symbol) && Number.isSafeInteger(r.centilots) && r.centilots > 0);
}

export interface Sentiment { symbol: string; buyPercent: number; sellPercent: number; traders: number }
/** Fewer traders than this and the split would say too much about a few people: no bar. */
export const SENTIMENT_MIN_TRADERS = 5;

/**
 * Order-panel sentiment bar (owner's screenshot 2026-12-13): how Helogen customers' open lots on one market split
 * between buy and sell, real and demo together. Only the percentages and the number of traders leave the
 * database; null when the symbol is bad or fewer than SENTIMENT_MIN_TRADERS people hold a position.
 */
export async function sentiment(q: Query, symbol: string): Promise<Sentiment | null> {
  if (!SYMBOL.test(symbol)) return null;
  const rows = await q(
    `SELECT coalesce(sum(volume_centilots) FILTER (WHERE side = 'buy'), 0)::bigint AS b,
            coalesce(sum(volume_centilots) FILTER (WHERE side = 'sell'), 0)::bigint AS s,
            count(DISTINCT user_id)::int AS n
     FROM positions WHERE status = 'open' AND symbol = $1`, [symbol]);
  const r = rows[0];
  const b = Number(r?.b ?? 0), s = Number(r?.s ?? 0), n = Number(r?.n ?? 0);
  if (!Number.isSafeInteger(b) || !Number.isSafeInteger(s) || n < SENTIMENT_MIN_TRADERS || b + s <= 0) return null;
  const buyPercent = Math.round((b * 100) / (b + s));
  return { symbol, buyPercent, sellPercent: 100 - buyPercent, traders: n };
}
