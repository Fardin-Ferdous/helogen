// Contract specifications page (owner, 2026-12-13): every tradable symbol with the terms staff set in the Admin CMS.
// Read-only and the same for every customer: contract size, volumes, leverage cap, swap rates and trading hours come
// from the database (symbol_specs, symbol_swaps, market_sessions); live spreads come from /api/prices in the browser.
// Nothing here is made up: a symbol without its own row shows the same code default the trade server uses.
import { SpecBook, SwapBook, SessionBook, defaultSpec, formatVolume, windowsText, bpText, daysText, DAY_NAMES, type Category } from '@helogen/trading';
import { deps } from './deps';
import { market } from './market';
import { accounts } from './accounts';

export const SPEC_MARKETS = ['forex', 'metals', 'energy', 'crypto', 'indices', 'stocks'] as const;
export type SpecMarket = (typeof SPEC_MARKETS)[number];

export interface SpecRowView {
  symbol: string; name: string; market: SpecMarket; digits: number; contractSize: number;
  minLot: string; maxLot: string; stepLot: string; maxLeverage: number;
  swapLong: string | null; swapShort: string | null; swapDays: string | null; tripleDay: string | null;
  hours: string; trade: 'open' | 'close_only' | 'paused';
}
export interface SpecTypeView { id: string; name: string; maxLeverage: number; spreadFromPips: string; commissionPerLotCents: number; commissionFrom: boolean }

const g = globalThis as typeof globalThis & { __helogenSpecBooks1?: Promise<{ specs: SpecBook; swaps: SwapBook; sessions: SessionBook }> };
function books() {
  return (g.__helogenSpecBooks1 ??= deps().then((d) => ({ specs: new SpecBook(d.query ?? undefined), swaps: new SwapBook(d.query ?? undefined), sessions: new SessionBook(d.query ?? undefined) })));
}

export async function contractSpecs(): Promise<{ rows: SpecRowView[]; types: SpecTypeView[] }> {
  const [m, b, acc] = await Promise.all([market(), books(), accounts()]);
  const [state, specMap, types] = await Promise.all([m.config.state(), b.specs.all(), acc.types(), b.sessions.load()]);
  const symbols = state.symbols.filter((s) => s.enabled && (SPEC_MARKETS as readonly string[]).includes(s.category)).sort((x, y) => x.sortOrder - y.sortOrder || x.symbol.localeCompare(y.symbol));
  const rows = await Promise.all(symbols.map(async (s): Promise<SpecRowView> => {
    const cat = s.category as Category;
    const spec = specMap.get(s.symbol) ?? defaultSpec(s.symbol, cat);
    const swap = await b.swaps.rateFor(s.symbol);
    return {
      symbol: s.symbol, name: s.name, market: s.category as SpecMarket, digits: s.digits, contractSize: spec.contractSize,
      minLot: formatVolume(spec.minVolume), maxLot: formatVolume(spec.maxVolume), stepLot: formatVolume(spec.volumeStep), maxLeverage: spec.maxLeverage,
      swapLong: swap ? bpText(swap.longBp) : null, swapShort: swap ? bpText(swap.shortBp) : null,
      swapDays: swap ? daysText(swap.days) : null, tripleDay: swap && swap.tripleDay !== null ? DAY_NAMES[swap.tripleDay] ?? null : null,
      hours: windowsText(b.sessions.windowsFor(s.symbol, cat)).replace(/\n/g, ', '), trade: s.tradeMode,
    };
  }));
  return {
    rows,
    types: types.filter((t) => !t.kinds || t.kinds.includes('real')).map((t) => ({ id: t.id, name: t.name, maxLeverage: t.maxLeverage, spreadFromPips: t.spreadFromPips, commissionPerLotCents: t.commissionPerLotCents, commissionFrom: Boolean(t.commissionFrom) })),
  };
}
