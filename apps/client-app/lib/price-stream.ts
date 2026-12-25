// Live price push for signed-in screens (owner, 2026-12-14: "candles move with every tick").
// One loop per server process reads the feed every 250 ms while anyone is listening and sends the customer snapshot
// to every listener only when it changed (same JSON as GET /api/prices: customer prices only). Nothing is fetched
// per listener, so many open tabs cost the price providers nothing extra.
// Abuse limits: at most PER_USER open streams per user and MAX_STREAMS per process; each stream ends after
// LIFETIME_MS so the browser reconnects and the session is checked again.
import 'server-only';
import { market } from './market';
import { tickEngines } from './engines';
import { PriceHub } from './price-hub';

export const TICK_MS = 250;
export const PER_USER = 8;
export const MAX_STREAMS = 2_000;
export const LIFETIME_MS = 5 * 60_000;
export const PING_MS = 15_000;
export const DOWN = JSON.stringify({ status: 'down', tradingPaused: true, quotes: [], asOf: null });

const g = globalThis as typeof globalThis & { __helogenPriceHub5?: PriceHub };
export const priceHub = (): PriceHub => (g.__helogenPriceHub5 ??= new PriceHub({
  read: async () => { tickEngines(); return JSON.stringify(await (await market()).feed.snapshot()); },
  fallback: DOWN, tickMs: TICK_MS, perUser: PER_USER, max: MAX_STREAMS,
}));
