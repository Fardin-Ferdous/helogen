// The background engines for hosting without workers (INLINE_ENGINES=on). Same services and rules as scripts/trade-,
// copy- and growth-worker.ts; every step is keyed or conditional in the database, so several processes may run at once.
// Not here: emails, payouts and on-chain deposits (they need their own workers and the company's provider keys).
import 'server-only';
import { env } from './env';
import { deps } from './deps';
import { controls } from './controls';
import { market } from './market';
import { trading, systemAccount } from './trading';
import { social } from './social';
import { supportServices } from './support';
import { EngineTimer } from './engine-timer';

const g = globalThis as typeof globalThis & { __helogenEngines1?: EngineTimer };
const timer = (): EngineTimer => (g.__helogenEngines1 ??= new EngineTimer([
  { name: 'trades', everyMs: 2_000, run: async () => { await (await trading())?.sweep(systemAccount); } },
  { name: 'bars', everyMs: 15_000, run: async () => { const m = await market(); await m.bars?.record(await m.feed.allCandles(Date.now() - 3 * 60_000)); } },
  { name: 'copies', everyMs: 10_000, run: async () => { await (await social())?.runEngine(); } },
  // Same emergency switch as the growth worker: read-only mode (or an unreadable switch) pauses rewards and commission.
  { name: 'growth', everyMs: 60_000, run: async () => { if (!(await controls().paused('read_only_mode'))) await (await supportServices())?.growth.runEngine(); } },
], (name, e) => console.error(`[engines] ${name}:`, (e as Error).message)));

/** Called while live prices are being sent. Does nothing unless INLINE_ENGINES is on. */
export function tickEngines(): void { if (env.INLINE_ENGINES) timer().tick(); }

/** One full pass (the daily job): also removes chart bars older than 14 days. */
export async function runEngines(): Promise<Record<string, boolean>> {
  const out = await timer().all();
  try { const d = await deps(); if (d.query) await (await market()).bars?.prune(14); } catch (e) { console.error('[engines] prune:', (e as Error).message); }
  return out;
}
