/**
 * Dealing desk (Step 8): the house's exposure per symbol, from the open trades the TradingService valued (deskBook).
 * Helogen takes the other side of every real trade, so the house is short what customers are long, and wins what they
 * lose. Read only: no money moves here. Closing a trade goes through a request an admin approved and TradingService.adminClose.
 */
import type { DeskRow } from './service.ts';

/** Default house limit per symbol: the largest net open volume of all customers together (HELOGEN_HOUSE_MAX_LOTS). */
export const DEFAULT_HOUSE_MAX_LOTS = 50;
/** HELOGEN_HOUSE_MAX_LOTS → centilots. Anything not a number from 0.01 to 10,000 gives the default. */
export function houseMaxCentilots(raw: string | undefined): number {
  const v = Number(raw ?? String(DEFAULT_HOUSE_MAX_LOTS));
  return Number.isFinite(v) && v > 0 && v <= 10_000 ? Math.round(v * 100) : DEFAULT_HOUSE_MAX_LOTS * 100;
}

export interface ExposureLine {
  symbol: string; trades: number;
  buyCentilots: number; sellCentilots: number;
  /** B-book customers' net volume: positive = customers are long, the house is short. A-book trades are covered at the LP. */
  netCentilots: number;
  /** A-book volume (both sides), copied to the LP: not the house's risk. */
  aBookCentilots: number;
  /** |net| as basis points of the house limit (10000 = at the limit). */
  limitUsedBp: number;
  /** B-book customers' floating result per account currency (minor units); the house result is the negative. */
  customerPnl: { currency: string; minor: bigint }[];
  /** A trade on this symbol has no fresh price: its result is not counted. */
  unpriced: number;
}

/** Exposure per symbol for one account kind (real by default: only real trades are the house's risk). */
export function exposure(rows: readonly DeskRow[], limitCentilots: number, kind: 'real' | 'demo' = 'real'): ExposureLine[] {
  const by = new Map<string, ExposureLine & { pnl: Map<string, bigint> }>();
  for (const r of rows) {
    const p = r.position;
    if (p.accountKind !== kind || p.status !== 'open') continue;
    let l = by.get(p.symbol);
    if (!l) { l = { symbol: p.symbol, trades: 0, buyCentilots: 0, sellCentilots: 0, netCentilots: 0, aBookCentilots: 0, limitUsedBp: 0, customerPnl: [], unpriced: 0, pnl: new Map() }; by.set(p.symbol, l); }
    l.trades++;
    if (p.book === 'a') { l.aBookCentilots += p.volume; continue; } // covered at the LP: no house risk, no house result
    if (p.side === 'buy') l.buyCentilots += p.volume; else l.sellCentilots += p.volume;
    if (r.pnlMinor === null) l.unpriced++;
    else l.pnl.set(p.currency, (l.pnl.get(p.currency) ?? 0n) + r.pnlMinor);
  }
  return [...by.values()].map(({ pnl, ...l }) => {
    const net = l.buyCentilots - l.sellCentilots;
    return {
      ...l, netCentilots: net,
      limitUsedBp: limitCentilots > 0 ? Math.round((Math.abs(net) * 10_000) / limitCentilots) : 0,
      customerPnl: [...pnl].sort(([a], [b]) => a.localeCompare(b)).map(([currency, minor]) => ({ currency, minor })),
    };
  }).sort((a, b) => Math.abs(b.netCentilots) - Math.abs(a.netCentilots) || a.symbol.localeCompare(b.symbol));
}

/** Desk list filter from the page's query string: kind, symbol and account number, all checked. */
export function deskFilter(q: { kind?: unknown; symbol?: unknown; account?: unknown }): { kind: 'real' | 'demo' | 'all'; symbol: string | null; account: string | null } {
  const kind = q.kind === 'demo' || q.kind === 'all' ? q.kind : 'real';
  const symbol = typeof q.symbol === 'string' && /^[A-Z0-9]{3,12}$/.test(q.symbol.trim().toUpperCase()) ? q.symbol.trim().toUpperCase() : null;
  const account = typeof q.account === 'string' && /^\d{4,12}$/.test(q.account.trim()) ? q.account.trim() : null;
  return { kind, symbol, account };
}
