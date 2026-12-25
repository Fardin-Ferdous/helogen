/**
 * Trading maths for Helogen's own web terminal. Integers only (CLAUDE.md 14: no floating point for money):
 * prices are integer "points" at the symbol's digits, volume is in centilots (1 = 0.01 lot), money is in minor units.
 *
 * Written rounding rules (also in BUILD_LOG.md, Phase 10 step 6):
 *  - profit and loss: truncated toward zero to the account's minor unit;
 *  - margin: rounded UP to the minor unit (never less margin than the exact amount);
 *  - converting from the quote currency to the account currency uses the price of the symbol itself, and only when
 *    the account currency is the symbol's quote currency (rate 1) or its base currency (rate = the price used).
 *    The rate is saved with every position (open_rate, close_rate). Any other pair is refused.
 */

export type Side = 'buy' | 'sell';
export type Category = 'crypto' | 'forex' | 'metals' | 'energy' | 'indices' | 'stocks';

/** Units of the base asset in one lot, by symbol or category. */
const CONTRACT_BY_CATEGORY: Record<Category, number> = { crypto: 1, forex: 100_000, metals: 100, energy: 1_000, indices: 1, stocks: 1 };
const CONTRACT_BY_SYMBOL: Record<string, number> = { XAGUSD: 5_000, XCUUSD: 25_000, XNGUSD: 10_000 };
/** Highest leverage per market, whatever the account allows (safer for volatile markets). */
export const LEVERAGE_CAP: Record<Category, number> = { crypto: 100, forex: 1_000, metals: 500, energy: 200, indices: 200, stocks: 20 };
/** Quote currency for symbols whose last three letters are not a currency. */
const QUOTE_BY_SYMBOL: Record<string, string> = { USOIL: 'USD', UKOIL: 'USD' };
const CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'JPY', 'AED', 'INR', 'CHF', 'CAD', 'AUD', 'NZD']);

export const VOLUME = { min: 1, max: 10_000, step: 1 } as const; // 0.01 to 100 lots
export const MAX_OPEN_PER_ACCOUNT = 200;

export function contractSize(symbol: string, category: Category): number {
  return CONTRACT_BY_SYMBOL[symbol] ?? CONTRACT_BY_CATEGORY[category] ?? 1;
}
/** cap = the symbol's own maximum (contract specs, Step 3); without one, the market's default. */
export function leverageFor(accountLeverage: number, category: Category, cap = LEVERAGE_CAP[category] ?? 100): number {
  return Math.max(1, Math.min(Math.floor(accountLeverage), cap));
}
export function quoteCurrency(symbol: string): string | null {
  if (QUOTE_BY_SYMBOL[symbol]) return QUOTE_BY_SYMBOL[symbol]!;
  const q = symbol.slice(-3);
  return symbol.length >= 6 && CURRENCIES.has(q) ? q : null;
}
export function baseCurrency(symbol: string): string | null {
  return quoteCurrency(symbol) && !QUOTE_BY_SYMBOL[symbol] ? symbol.slice(0, -3) : null;
}

/** How the result in the quote currency becomes the account currency: 'direct' (same) or 'divide' (by the price). */
export type Conversion = 'direct' | 'divide';
export function conversionFor(symbol: string, accountCurrency: string): Conversion | null {
  const q = quoteCurrency(symbol);
  if (!q) return null;
  if (q === accountCurrency) return 'direct';
  if (baseCurrency(symbol) === accountCurrency) return 'divide';
  return null;
}

/** "0.01" → 1, "1.5" → 150. Two decimals at most; outside 0.01–100 lots → null. */
export function parseVolume(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d{1,3}(\.\d{1,2})?$/.test(raw.trim())) return null;
  const [i, f = ''] = raw.trim().split('.') as [string, string?];
  const v = Number(i) * 100 + Number(f.padEnd(2, '0'));
  return Number.isSafeInteger(v) && v >= VOLUME.min && v <= VOLUME.max ? v : null;
}
export function formatVolume(centilots: number): string {
  return `${Math.floor(centilots / 100)}.${String(centilots % 100).padStart(2, '0')}`;
}

/** "46468.45" at 2 digits → 4646845. Plain positive decimals only, no more decimals than the symbol has. */
export function parsePrice(raw: unknown, digits: number): number | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(s)) return null;
  const [i, f = ''] = s.split('.') as [string, string?];
  if (f.length > digits) return null;
  const p = BigInt(i + f.padEnd(digits, '0'));
  return p > 0n && p <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(p) : null;
}
export function pointsText(points: bigint | number, digits: number): string {
  const p = BigInt(points);
  if (digits === 0) return p.toString();
  const s = p.toString().padStart(digits + 1, '0');
  return `${s.slice(0, -digits)}.${s.slice(-digits)}`;
}

/** lotDivisor: 1 for normal accounts; 100 for cent accounts (one cent lot is 1/100 of a standard lot, money stays in the ledger currency). */
export interface Spec { symbol: string; digits: number; contract: number; conversion: Conversion; minorDigits: number; lotDivisor: number }

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/**
 * Margin in account minor units for opening `volume` at `pricePoints` with `leverage`.
 * direct: lots × contract × price ÷ leverage; divide: lots × contract ÷ leverage (the notional is already in the
 * account currency, as base currency). Rounded up.
 */
export function marginMinor(s: Spec, volume: number, pricePoints: number, leverage: number): bigint {
  const unit = 10n ** BigInt(s.minorDigits);
  const num = BigInt(volume) * BigInt(s.contract) * unit;
  const lot = BigInt(s.lotDivisor);
  if (s.conversion === 'direct') return ceilDiv(num * BigInt(pricePoints), 100n * 10n ** BigInt(s.digits) * BigInt(leverage) * lot);
  return ceilDiv(num, 100n * BigInt(leverage) * lot);
}

/**
 * Profit (+) or loss (−) in account minor units when a position opened at `open` is closed at `close`.
 * Buy: (close − open); sell: (open − close). divide: the quote-currency result is divided by the close price.
 * Truncated toward zero.
 */
export function profitMinor(s: Spec, side: Side, volume: number, open: number, close: number): bigint {
  const diff = BigInt(side === 'buy' ? close - open : open - close);
  const unit = 10n ** BigInt(s.minorDigits);
  const num = BigInt(volume) * BigInt(s.contract) * diff * unit;
  const lot = BigInt(s.lotDivisor);
  if (s.conversion === 'direct') return num / (100n * 10n ** BigInt(s.digits) * lot); // BigInt division truncates toward zero
  return num / (100n * BigInt(close) * lot);
}

/**
 * Spread the customer paid on one side of a trade (Step 6 broker income), against the mid of the market quote, in
 * account minor units. `paying` = the side that deals at the ask (buy open, sell close); else it deals at the bid.
 * mid2 = bid + ask (twice the mid, kept whole). Truncated toward zero (never overstates income).
 */
export function spreadValueMinor(s: Spec, volume: number, pricePoints: number, mid2: number, paying: boolean): bigint {
  const diff2 = BigInt(paying ? 2 * pricePoints - mid2 : mid2 - 2 * pricePoints);
  const num = BigInt(volume) * BigInt(s.contract) * diff2 * 10n ** BigInt(s.minorDigits);
  const lot = BigInt(s.lotDivisor);
  if (s.conversion === 'direct') return num / (200n * 10n ** BigInt(s.digits) * lot);
  return num / (200n * BigInt(pricePoints) * lot);
}

/** Rate saved with a position: units of the quote currency for one unit of the account currency. */
export function rateText(s: Spec, pricePoints: number): string {
  return s.conversion === 'direct' ? '1' : pointsText(pricePoints, s.digits);
}

/**
 * The account type's spread around the market mid price. percent 100 = the market quote unchanged; 0 = raw (bid and
 * ask meet at the mid). The new bid is rounded down and the ask up, so the spread is never below the exact share.
 */
export function typeQuote<Q extends { bidPoints: number; askPoints: number }>(q: Q, percent: number): Q {
  if (percent === 100) return q;
  const spread = q.askPoints - q.bidPoints;
  const sum = q.bidPoints + q.askPoints; // 2 × mid, kept whole
  const wide = Math.max(0, spread) * percent; // 100 × (new spread)
  const bid = Math.floor((sum * 100 - wide) / 200);
  const ask = Math.ceil((sum * 100 + wide) / 200);
  return { ...q, bidPoints: Math.max(1, bid), askPoints: Math.max(1, ask, bid) };
}

/** Commission for one side of a trade, in account minor units: per-lot rate × lots, rounded UP. Cent lots pay on standard-lot size. */
export function commissionMinor(perLotMinor: number, volume: number, lotDivisor = 1): bigint {
  if (perLotMinor <= 0) return 0n;
  return ceilDiv(BigInt(perLotMinor) * BigInt(volume), 100n * BigInt(lotDivisor));
}

/** The price a position closes at now: a buy sells at the bid, a sell buys back at the ask. */
export const closePrice = (side: Side, q: { bidPoints: number; askPoints: number }) => (side === 'buy' ? q.bidPoints : q.askPoints);
/** The price a position opens at: a buy at the ask, a sell at the bid. */
export const openPrice = (side: Side, q: { bidPoints: number; askPoints: number }) => (side === 'buy' ? q.askPoints : q.bidPoints);

/**
 * Stop loss / take profit must be on the right side of the current closing price:
 * buy: stop loss below, take profit above; sell: stop loss above, take profit below.
 */
export function levelsOk(side: Side, closeAt: number, sl: number | null, tp: number | null): 'ok' | 'sl' | 'tp' {
  if (sl !== null && (side === 'buy' ? sl >= closeAt : sl <= closeAt)) return 'sl';
  if (tp !== null && (side === 'buy' ? tp <= closeAt : tp >= closeAt)) return 'tp';
  return 'ok';
}
/** Did the current closing price reach a stop loss or take profit? */
export function hit(side: Side, closeAt: number, sl: number | null, tp: number | null): 'stop_loss' | 'take_profit' | null {
  if (sl !== null && (side === 'buy' ? closeAt <= sl : closeAt >= sl)) return 'stop_loss';
  if (tp !== null && (side === 'buy' ? closeAt >= tp : closeAt <= tp)) return 'take_profit';
  return null;
}

/** Margin level in basis points of a percent (10000 = 100 %); null when no margin is used. */
export function marginLevelBp(equity: bigint, used: bigint): number | null {
  if (used <= 0n) return null;
  const bp = (equity * 10_000n) / used;
  return Number(bp > 10n ** 12n ? 10n ** 12n : bp < -(10n ** 12n) ? -(10n ** 12n) : bp);
}
/** Stop-out: equity at or below 0, or margin level at or below the account type's stop-out percent. */
export function stoppedOut(equity: bigint, used: bigint, stopOutPercent: number): boolean {
  if (used <= 0n) return false;
  if (equity <= 0n) return true;
  const level = marginLevelBp(equity, used)!;
  return stopOutPercent > 0 && level <= stopOutPercent * 100;
}
