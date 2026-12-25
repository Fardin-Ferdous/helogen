/**
 * DEVELOPMENT ONLY: made-up closed trades for demo accounts, so the Performance page has something to show
 * before the trading server exists (Phase 12). Reproducible from the account id. The database refuses these
 * ("demo_sim") on real accounts.
 */
import { createHash } from 'node:crypto';
import { INSTRUMENTS } from '@helogen/accounts';

export interface SimDeal {
  ticket: number; symbol: string; side: 'buy' | 'sell'; volumeCentilots: number; digits: number;
  openPricePoints: bigint; closePricePoints: bigint; openedAt: Date; closedAt: Date;
  profitMinor: bigint; commissionMinor: bigint; swapMinor: bigint; swapSavedMinor: bigint;
}

/** Money per price point per 0.01 lot, in minor units ×100 (so fractions stay integers). */
const POINT_VALUE_X100: Record<string, number> = { EURUSD: 100, GBPUSD: 100, USDJPY: 67, XAUUSD: 100, BTCUSD: 1, USOIL: 1_000 };
const MAX_CENTILOTS: Record<string, number> = { BTCUSD: 10, XAUUSD: 50 };

export function simulateDeals(accountId: string, typeId: string, now: number, opts: { count?: number; days?: number } = {}): SimDeal[] {
  const count = opts.count ?? 150, days = opts.days ?? 120;
  let n = 0;
  const r = () => createHash('sha256').update(`${accountId}:${n++}`).digest().readUInt32BE(0) / 0xffffffff;
  const out: SimDeal[] = [];
  for (let i = 0; i < count; i++) {
    const inst = INSTRUMENTS[Math.floor(r() * INSTRUMENTS.length)]!;
    const side = r() < 0.5 ? 'buy' : 'sell';
    const win = r() < 0.54;
    const volumeCentilots = 1 + Math.floor(r() * (MAX_CENTILOTS[inst.symbol] ?? 200));
    const move = Math.max(1, Math.round(inst.volatility * (3 + r() * 40)));
    const open = inst.startMid + Math.round((r() - 0.5) * inst.volatility * 400);
    const up = (side === 'buy') === win;
    const close = Math.max(1, open + (up ? move : -move));
    const profitMinor = BigInt(Math.round(((win ? 1 : -1) * move * volumeCentilots * (POINT_VALUE_X100[inst.symbol] ?? 100)) / 100));
    const closedAt = new Date(now - Math.floor(r() * days * 86_400_000));
    const heldMin = 5 + Math.floor(r() * (r() < 0.3 ? 4_000 : 600));
    const openedAt = new Date(closedAt.getTime() - heldMin * 60_000);
    const nights = Math.floor(heldMin / 1_440);
    const swap = BigInt(nights * volumeCentilots * (2 + Math.floor(r() * 6)));
    const swapFree = typeId === 'standard' || typeId === 'cent';
    const commissionMinor = typeId === 'raw' ? -BigInt(Math.round((volumeCentilots * 700) / 100)) : typeId === 'zero' ? -BigInt(Math.round((volumeCentilots * 40) / 100)) : 0n;
    out.push({
      ticket: i + 1, symbol: inst.symbol, side, volumeCentilots, digits: inst.digits,
      openPricePoints: BigInt(Math.max(1, open)), closePricePoints: BigInt(close), openedAt, closedAt,
      profitMinor, commissionMinor, swapMinor: swapFree ? 0n : -swap, swapSavedMinor: swapFree ? swap : 0n,
    });
  }
  return out;
}
