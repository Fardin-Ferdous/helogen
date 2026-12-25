// Trader-section feature switches published from the staff panel (owner, 2026-12-13). The flag registries
// (lib/look.ts, lib/controls.ts) ask here first; only keys in TRADER_FEATURES can ever be set, so real trading and
// client-to-client transfers stay developer-controlled. The published set is read through the site-config cache
// (~3 s): a stale copy triggers a refresh in the background, so a change shows within seconds without a restart.
import { TRADER_FEATURES } from '@helogen/content';

const SETTABLE = new Set(TRADER_FEATURES.map((f) => f.key));
const STALE_MS = 3_000;
const g = globalThis as typeof globalThis & { __traderOverrides?: { at: number; map: Record<string, boolean>; refresh: (() => void) | null; busy: boolean } };
const store = () => (g.__traderOverrides ??= { at: 0, map: {}, refresh: null, busy: false });

/** Called by site-config after each read of the published set. */
export function setTraderFeatures(map: Record<string, boolean>): void {
  const s = store();
  const clean: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(map)) if (SETTABLE.has(k) && typeof v === 'boolean') clean[k] = v;
  s.map = clean; s.at = Date.now();
}
/** site-config registers how to re-read (kept here to avoid an import cycle with lib/look). */
export function onTraderRefresh(fn: () => Promise<unknown>): void {
  const s = store();
  s.refresh = () => { if (s.busy) return; s.busy = true; void fn().catch(() => undefined).finally(() => { s.busy = false; }); };
}
/** The published value for a settable key, or undefined to use the code default. */
export function traderOverride(key: string): boolean | undefined {
  if (!SETTABLE.has(key)) return undefined;
  const s = store();
  if (Date.now() - s.at > STALE_MS) s.refresh?.();
  return Object.hasOwn(s.map, key) ? s.map[key] : undefined;
}
