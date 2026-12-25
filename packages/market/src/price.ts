/**
 * Price numbers without floating point (CLAUDE.md 14).
 *
 * Providers send decimal strings ("46468.45000000"). Inside, a price is an integer number of "points" at the symbol's
 * digits (BTCUSD, 2 digits: 46468.45 → 4646845). Written rounding rule for prices taken from a provider:
 *   - the SELL price (bid) is rounded DOWN to the symbol's digits,
 *   - the BUY price (ask) is rounded UP,
 * so the spread a customer sees is never narrower than the provider's. Markup is then added in whole points.
 */
import { pointsToDecimal } from '@helogen/accounts';

export { pointsToDecimal };

/** A plain positive decimal as providers send it: up to 12 digits before and after the dot. No signs, no exponent. */
export const DECIMAL = /^\d{1,12}(\.\d{1,12})?$/;

/** Decimal string → integer points at `digits`, rounding down or up. null for anything that is not a plain decimal. */
export function decimalToPoints(value: string, digits: number, round: 'down' | 'up'): number | null {
  if (typeof value !== 'string' || !DECIMAL.test(value) || !Number.isInteger(digits) || digits < 0 || digits > 8) return null;
  const [int, frac = ''] = value.split('.') as [string, string?];
  const kept = frac.slice(0, digits).padEnd(digits, '0');
  let points = BigInt(int + kept);
  if (round === 'up' && /[1-9]/.test(frac.slice(digits))) points += 1n;
  return points > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(points);
}

/** Decimal string → bigint at 8 digits (for comparing prices from one source, e.g. the jump check). */
export function toE8(value: string): bigint | null {
  const p = decimalToPoints(value, 8, 'down');
  return p === null ? null : BigInt(p);
}

/**
 * Customer prices from the provider's prices and the symbol's settings:
 *  1. bid rounded down, ask rounded up (above);
 *  2. markup: bid − ⌊markup/2⌋, ask + ⌈markup/2⌉ (an odd point goes to the ask);
 *  3. minimum spread: if the spread is still below it, widen the same way.
 * Returns null for prices that cannot be shown (zero, crossed, too big).
 */
export function customerPrice(rawBid: string, rawAsk: string, s: { digits: number; markupPoints: number; minSpreadPoints: number }): { bid: number; ask: number } | null {
  let bid = decimalToPoints(rawBid, s.digits, 'down');
  let ask = decimalToPoints(rawAsk, s.digits, 'up');
  if (bid === null || ask === null || bid <= 0 || ask < bid) return null;
  const widen = (extra: number) => { bid! -= Math.floor(extra / 2); ask! += Math.ceil(extra / 2); };
  if (s.markupPoints > 0) widen(s.markupPoints);
  if (ask - bid < s.minSpreadPoints) widen(s.minSpreadPoints - (ask - bid));
  if (bid <= 0 || !Number.isSafeInteger(ask)) return null;
  return { bid, ask };
}
