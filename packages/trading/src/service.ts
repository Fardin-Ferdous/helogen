/**
 * Helogen's own web terminal: open, change and close trades on demo and real accounts.
 *
 * Safety rules (CLAUDE.md):
 *  - every price comes from the server (MarketFeed.tradeCheck), never from the browser;
 *  - every call checks the signed-in owner (the account and every position are looked up by user_id);
 *  - every open and close has an idempotency key and is one SERIALIZABLE statement under the account row lock;
 *  - real accounts: NID approved (KYC allowance) AND the `trading.real` flag; their results move only through the
 *    ledger module; demo accounts change only their demo balance;
 *  - positions follow the open → closed state machine enforced by the database (migration 0016).
 */
import {
  conversionFor, contractSize, leverageFor, typeQuote, commissionMinor, parseVolume, parsePrice, marginMinor, profitMinor, rateText, closePrice, openPrice,
  levelsOk, hit, stoppedOut, spreadValueMinor, marginLevelBp, pointsText, formatVolume, MAX_OPEN_PER_ACCOUNT, type Side, type Category, type Spec,
} from './contract.ts';
import { TradingRepo, type Position, type CloseReason, type PendingOrder, type CloseInput } from './repo.ts';
import { termsFor, type PriceTerms } from './pricing.ts';
import { volumeFits, type SymbolSpec } from './specs.ts';
import { swapAmount, nightsOn, lastRollover, rolloverAt, ROLLOVER_GRACE_MS, ROLLOVER_LOOKBACK_DAYS, type SwapRate } from './swaps.ts';

export const TRADE_MESSAGES = {
  account: 'Choose one of your trading accounts.',
  locked: 'Verify your profile to trade on a real account.',
  realOff: 'Trading on real accounts opens soon. Use a demo account for now.',
  off: 'The web terminal is not available right now.',
  side: 'Choose Buy or Sell.',
  volume: 'Volume: 0.01 to 100 lots, like 0.10.',
  volumeSymbol: 'This volume is not allowed for this symbol. Check its lot size limits.',
  closed: 'This market is closed now. Try again when it opens.',
  symbol: 'This symbol is not offered.',
  currency: 'This symbol cannot be traded on an account in this currency.',
  price: 'Enter a price like 1.08500, with at most the symbol\'s decimals.',
  sl: 'Stop loss must be below the price for Buy and above it for Sell.',
  tp: 'Take profit must be above the price for Buy and below it for Sell.',
  margin: 'Not enough free margin for this trade.',
  tooMany: 'Too many open trades on this account. Close some first.',
  exposure: 'This market is very busy right now. Try a smaller volume.',
  noPrice: 'There is no price right now. Please try again shortly.',
  notOpen: 'This trade is not open any more.',
  rate: 'Too many orders. Please wait a moment.',
  busy: 'Something went wrong. Please try again.',
  pendingPrice: 'Choose a price above or below the market price.',
  notPending: 'This order is not waiting any more.',
  tooManyPending: 'Too many pending orders on this account. Cancel some first.',
} as const;
export type TradeCode = keyof typeof TRADE_MESSAGES | 'market';

type Fail = { ok: false; code: TradeCode; message: string };
const fail = (code: keyof typeof TRADE_MESSAGES): Fail => ({ ok: false, code, message: TRADE_MESSAGES[code] });

/** A trading account as the app resolved it for the signed-in owner (AccountsService.get). */
export interface TradeAccount {
  id: string; userId: string; number: string; kind: 'real' | 'demo'; currency: string; leverage: number;
  status: 'active' | 'archived'; stopOutPercent: number; marginCallPercent: number; cent: boolean;
  /** Account type's spread as a percent of the market spread (100 = as quoted, 0 = raw). Optional: 100. */
  spreadPercent?: number;
  /** Commission per lot per side in account minor units (0 = none). Charged both sides, fixed at open, taken from the result at close. */
  commissionPerLotMinor?: number;
  /** Customer's pricing group and own terms (Step 2); they win over the two values above (see termsFor). */
  pricing?: PriceTerms;
  /** No swap on this account (its type or the customer is swap-free, Step 5). */
  swapFree?: boolean;
}
export interface SymbolInfo { symbol: string; name: string; category: Category; digits: number; trade: 'open' | 'close_only' | 'paused'; spec?: SymbolSpec }
export interface LiveQuote { bidPoints: number; askPoints: number; stale: boolean; ts: number }
export type PriceCheck =
  | { ok: true; bidPoints: number; askPoints: number; digits: number; ts: number }
  | { ok: false; reason: string; message: string };

export interface TradingConfig {
  repo: TradingRepo;
  /** Server prices: MarketFeed.tradeCheck for execution, plus the shown symbols and their current quotes for valuation. */
  prices: {
    tradeCheck(symbol: string, intent: 'open' | 'close'): Promise<PriceCheck>;
    symbols(): Promise<SymbolInfo[]>;
    quotes(): Promise<Map<string, LiveQuote>>;
  };
  /** Ledger for real accounts (@helogen/money LedgerRepo). */
  ledger: {
    ensureTrading(userId: string, tradingAccountId: string, currency: string): Promise<string>;
    ensureTradingPnl(currency: string): Promise<string>;
    closeTradeReal(c: { positionId: string; userId: string | null; closeKey: string; closePricePoints: number; closeRate: string; reason: string; profitMinor: bigint; swapMinor?: bigint; spreadMinor?: bigint; commissionMinor?: bigint }): Promise<{ id: string; profitMinor: bigint } | null>;
  } | null;
  /** May this user trade on real accounts now? (NID approved, not under review, `trading.real` flag on.) */
  realAllowed(userId: string): Promise<'ok' | 'locked' | 'off'>;
  /** Order rate limit per user: true = allowed. */
  allowOrder?(userId: string): Promise<boolean>;
  /** Real money: the house's largest net open volume per symbol, in centilots (null = no cap). */
  houseLimitCentilots?(symbol: string): number | null;
  /** A-book / B-book (Step 9): the book a new real trade goes to. Missing = 'b' (the house takes the other side). */
  routing?: { bookFor(userId: string, symbol: string): Promise<'a' | 'b'> };
  /** Trading sessions and holidays (Step 4). Missing = always open. */
  sessions?: { isOpen(symbol: string): Promise<boolean> };
  /** Swap rates (Step 5). Missing = no swap is charged. */
  swaps?: { rateFor(symbol: string): Promise<SwapRate | null> };
  /** Clock for the swap rollover (tests). */
  now?: () => number;
}

export interface PositionView {
  id: string; ticket: string; symbol: string; side: Side; volume: string; openPrice: string; currentPrice: string | null;
  stopLoss: string | null; takeProfit: string | null; profitMinor: string | null; marginMinor: string; openedAt: string; digits: number;
}
/** One open trade on the dealing desk (Step 8). pnlMinor: the customer's floating result in the account currency. */
export interface DeskRow { position: Position; accountNumber: string; nowPoints: number | null; pnlMinor: bigint | null }
export interface ClosedView { id: string; ticket: string; symbol: string; side: Side; volume: string; openPrice: string; closePrice: string; profitMinor: string; reason: CloseReason; openedAt: string; closedAt: string }
export interface PendingView {
  id: string; ticket: string; symbol: string; side: Side; kind: 'limit' | 'stop'; volume: string; price: string; stopLoss: string | null; takeProfit: string | null;
  status: 'pending' | 'filled' | 'cancelled' | 'failed'; failureReason: string | null; createdAt: string; doneAt: string | null; digits: number;
}
/** Most pending orders one account may have waiting. */
export const MAX_PENDING_PER_ACCOUNT = 50;
export interface AccountSummary {
  accountId: string; number: string; kind: 'real' | 'demo'; currency: string; leverage: number;
  balanceMinor: string; equityMinor: string; marginMinor: string; freeMarginMinor: string; marginLevelBp: number | null;
  marginCall: boolean; priced: boolean; positions: PositionView[];
}

const goodKey = (k: unknown): k is string => typeof k === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(k);
const sideOf = (v: unknown): Side | null => (v === 'buy' || v === 'sell' ? v : null);
const pendingView = (o: PendingOrder): PendingView => ({
  id: o.id, ticket: o.ticket, symbol: o.symbol, side: o.side, kind: o.kind, volume: formatVolume(o.volume), price: pointsText(o.pricePoints, o.digits),
  stopLoss: o.stopLossPoints === null ? null : pointsText(o.stopLossPoints, o.digits), takeProfit: o.takeProfitPoints === null ? null : pointsText(o.takeProfitPoints, o.digits),
  status: o.status, failureReason: o.failureReason, createdAt: o.createdAt.toISOString(), doneAt: o.doneAt ? o.doneAt.toISOString() : null, digits: o.digits,
});
/** Has the market reached a pending order's level? Buys watch the ask, sells the bid. */
export function pendingHit(o: { side: Side; kind: 'limit' | 'stop'; pricePoints: number }, q: { bidPoints: number; askPoints: number }): boolean {
  if (o.side === 'buy') return o.kind === 'limit' ? q.askPoints <= o.pricePoints : q.askPoints >= o.pricePoints;
  return o.kind === 'limit' ? q.bidPoints >= o.pricePoints : q.bidPoints <= o.pricePoints;
}
/** Codes that mean "try again later" for a triggered pending order (it keeps waiting). */
const RETRY_CODES = new Set(['market', 'noPrice', 'rate', 'busy', 'locked', 'realOff', 'off', 'closed']);

export class TradingService {
  private readonly rolledAt = new Map<string, number>();
  constructor(private readonly cfg: TradingConfig) {}

  private spec(a: TradeAccount, s: SymbolInfo): Spec | null {
    const conversion = conversionFor(s.symbol, a.currency);
    if (!conversion) return null;
    return { symbol: s.symbol, digits: s.digits, contract: s.spec?.contractSize ?? contractSize(s.symbol, s.category), conversion, minorDigits: a.currency === 'JPY' ? 0 : 2, lotDivisor: a.cent ? 100 : 1 };
  }
  private specOf(a: TradeAccount, p: Position): Spec {
    return { symbol: p.symbol, digits: p.digits, contract: p.contractSize, conversion: conversionFor(p.symbol, a.currency) ?? 'direct', minorDigits: a.currency === 'JPY' ? 0 : 2, lotDivisor: a.cent ? 100 : 1 };
  }

  /** The quote this account trades at on a symbol: the market quote reshaped by its spread (client > group > type). */
  private qa<Q extends { bidPoints: number; askPoints: number }>(a: TradeAccount, symbol: string, q: Q): Q {
    return typeQuote(q, termsFor(a, symbol).spreadPercent);
  }
  /** Round-turn commission (open + close side) for a new trade at today's terms, in account minor units. */
  private fee(a: TradeAccount, symbol: string, volume: number): bigint {
    return 2n * commissionMinor(termsFor(a, symbol).commissionPerLotMinor, volume, a.cent ? 100 : 1);
  }
  /** The commission of an open trade: the one fixed when it opened (older trades: today's terms). */
  private feeOf(a: TradeAccount, p: Position): bigint {
    return p.commissionMinor ?? this.fee(a, p.symbol, p.volume);
  }

  /** Is the symbol's market open now (sessions and holidays)? */
  private async isOpen(symbol: string): Promise<boolean> {
    return !this.cfg.sessions || (await this.cfg.sessions.isOpen(symbol));
  }

  /** Common gate for every trading call. */
  private async gate(a: TradeAccount | null, userId: string): Promise<Fail | null> {
    if (!a || a.userId !== userId || a.status !== 'active') return fail('account');
    if (a.kind === 'real') {
      const r = await this.cfg.realAllowed(userId);
      if (r === 'locked') return fail('locked');
      if (r === 'off') return fail('realOff');
      if (!this.cfg.ledger) return fail('off');
      await this.cfg.ledger.ensureTrading(userId, a.id, a.currency);
      await this.cfg.ledger.ensureTradingPnl(a.currency);
    }
    return null;
  }

  /** Floating result of each open position at current quotes; `priced` false when any symbol has no fresh quote. */
  private value(a: TradeAccount, open: Position[], quotes: Map<string, LiveQuote>) {
    let floating = 0n, used = 0n, priced = true;
    const each = new Map<string, { now: number | null; pnl: bigint | null }>();
    for (const p of open) {
      used += p.marginMinor;
      const raw = quotes.get(p.symbol);
      const q = raw ? this.qa(a, p.symbol, raw) : undefined;
      if (!q || q.stale) { priced = false; each.set(p.id, { now: q ? closePrice(p.side, q) : null, pnl: null }); continue; }
      const now = closePrice(p.side, q);
      const pnl = profitMinor(this.specOf(a, p), p.side, p.volume, p.openPricePoints, now) - this.feeOf(a, p) + p.swapMinor;
      floating += pnl;
      each.set(p.id, { now, pnl });
    }
    return { floating, used, priced, each };
  }

  /**
   * Free margin (Step 14): the open trades of a real account at current prices, for a withdrawal or transfer out.
   * floatingMinor is the result net of commission and swap; priced is false when any trade has no fresh price.
   * The money statement checks the trades are still exactly these, under the same account row lock.
   */
  async openValue(a: TradeAccount): Promise<{ openIds: string[]; floatingMinor: bigint; priced: boolean }> {
    const [open, quotes] = await Promise.all([this.cfg.repo.openPositions(a.userId, a.id), this.cfg.prices.quotes()]);
    const v = this.value(a, open, quotes);
    return { openIds: open.map((p) => p.id).sort(), floatingMinor: v.floating, priced: v.priced };
  }

  /** Equity history for the Performance chart: at most one write a minute per account, only with fresh prices for every
   *  open trade, never blocking or failing the reading itself. Display only (no money moves). */
  private readonly equityNoted = new Map<string, number>();
  private noteEquity(a: TradeAccount, equity: bigint, balance: bigint, priced: boolean): void {
    if (!priced || typeof this.cfg.repo.saveEquity !== 'function') return;
    const now = this.cfg.now?.() ?? Date.now();
    if (now - (this.equityNoted.get(a.id) ?? 0) < 60_000) return;
    this.equityNoted.set(a.id, now);
    if (this.equityNoted.size > 5_000) this.equityNoted.clear();
    void this.cfg.repo.saveEquity(a.id, new Date(now).toISOString().slice(0, 10), equity, balance, a.currency).catch(() => { /* chart only */ });
  }

  /** Balance, equity, margin and open trades of one of the owner's accounts, at current prices. */
  async summary(userId: string, a: TradeAccount | null): Promise<{ ok: true; summary: AccountSummary } | Fail> {
    if (!a || a.userId !== userId || a.status !== 'active') return fail('account');
    const [open, quotes] = await Promise.all([this.cfg.repo.openPositions(userId, a.id), this.cfg.prices.quotes()]);
    const balance = await this.cfg.repo.balance(a.id, a.kind);
    const v = this.value(a, open, quotes);
    const equity = balance + v.floating;
    const level = marginLevelBp(equity, v.used);
    this.noteEquity(a, equity, balance, v.priced);
    return {
      ok: true,
      summary: {
        accountId: a.id, number: a.number, kind: a.kind, currency: a.currency, leverage: a.leverage,
        balanceMinor: balance.toString(), equityMinor: equity.toString(), marginMinor: v.used.toString(), freeMarginMinor: (equity - v.used).toString(),
        marginLevelBp: level, marginCall: level !== null && level <= a.marginCallPercent * 100, priced: v.priced,
        positions: open.map((p) => {
          const e = v.each.get(p.id)!;
          return {
            id: p.id, ticket: p.ticket, symbol: p.symbol, side: p.side, volume: formatVolume(p.volume), digits: p.digits,
            openPrice: pointsText(p.openPricePoints, p.digits), currentPrice: e.now === null ? null : pointsText(e.now, p.digits),
            stopLoss: p.stopLossPoints === null ? null : pointsText(p.stopLossPoints, p.digits),
            takeProfit: p.takeProfitPoints === null ? null : pointsText(p.takeProfitPoints, p.digits),
            profitMinor: e.pnl === null ? null : e.pnl.toString(), marginMinor: p.marginMinor.toString(), openedAt: p.openedAt.toISOString(),
          };
        }),
      },
    };
  }

  async closedTrades(userId: string, a: TradeAccount | null, limit = 50): Promise<{ ok: true; trades: ClosedView[] } | Fail> {
    if (!a || a.userId !== userId) return fail('account');
    const rows = await this.cfg.repo.closed(userId, a.id, limit);
    return {
      ok: true,
      trades: rows.map((p) => ({
        id: p.id, ticket: p.ticket, symbol: p.symbol, side: p.side, volume: formatVolume(p.volume), openPrice: pointsText(p.openPricePoints, p.digits),
        closePrice: pointsText(p.closePricePoints!, p.digits), profitMinor: p.profitMinor!.toString(), reason: p.closeReason!,
        openedAt: p.openedAt.toISOString(), closedAt: p.closedAt!.toISOString(),
      })),
    };
  }

  private parseLevel(raw: unknown, digits: number): number | null | 'bad' {
    if (raw === undefined || raw === null || raw === '') return null;
    const p = parsePrice(raw, digits);
    return p === null ? 'bad' : p;
  }

  /** Market order: buy at the ask or sell at the bid, from the server's price. */
  async open(userId: string, a: TradeAccount | null, raw: { symbol: unknown; side: unknown; volume: unknown; stopLoss?: unknown; takeProfit?: unknown; idempotencyKey: unknown }) {
    if (!goodKey(raw.idempotencyKey)) return fail('busy');
    return this.openWith(userId, a, raw, `open:${userId}:${raw.idempotencyKey}`, true);
  }

  /** Market order with a server-made key (customer orders and pending-order fills use different key prefixes). */
  private async openWith(userId: string, a: TradeAccount | null, raw: { symbol: unknown; side: unknown; volume: unknown; stopLoss?: unknown; takeProfit?: unknown }, openKey: string, limited: boolean) {
    const g = await this.gate(a, userId);
    if (g) return g;
    const acct = a!;
    const side = sideOf(raw.side);
    if (!side) return fail('side');
    const volume = parseVolume(raw.volume);
    if (volume === null) return fail('volume');
    const sym = typeof raw.symbol === 'string' ? (await this.cfg.prices.symbols()).find((s) => s.symbol === raw.symbol) : undefined;
    if (!sym) return fail('symbol');
    if (!volumeFits(volume, sym.spec)) return fail('volumeSymbol');
    const spec = this.spec(acct, sym);
    if (!spec) return fail('currency');
    if (!(await this.isOpen(sym.symbol))) return fail('closed');
    const sl = this.parseLevel(raw.stopLoss, sym.digits);
    const tp = this.parseLevel(raw.takeProfit, sym.digits);
    if (sl === 'bad' || tp === 'bad') return fail('price');
    if (limited && this.cfg.allowOrder && !(await this.cfg.allowOrder(userId))) return fail('rate');
    const book = acct.kind === 'real' && this.cfg.routing ? await this.cfg.routing.bookFor(userId, sym.symbol) : 'b';

    for (let attempt = 0; attempt < 3; attempt++) {
      const live = await this.cfg.prices.tradeCheck(sym.symbol, 'open');
      if (!live.ok) return { ok: false as const, code: 'market' as const, message: live.message };
      const px = this.qa(acct, sym.symbol, live);
      const at = openPrice(side, px);
      const lv = levelsOk(side, closePrice(side, px), sl, tp);
      if (lv !== 'ok') return fail(lv);
      const open = await this.cfg.repo.openPositions(userId, acct.id);
      const v = this.value(acct, open, await this.cfg.prices.quotes());
      if (!v.priced) return fail('noPrice');
      const margin = marginMinor(spec, volume, at, leverageFor(acct.leverage, sym.category, sym.spec?.maxLeverage));
      const r = await this.cfg.repo.open({
        userId, tradingAccountId: acct.id, accountKind: acct.kind, currency: acct.currency, symbol: sym.symbol, side, volume,
        digits: sym.digits, contractSize: spec.contract, openPricePoints: at, openQuoteTs: px.ts, marginMinor: margin, openRate: rateText(spec, at),
        stopLossPoints: sl, takeProfitPoints: tp, openKey, commissionMinor: this.fee(acct, sym.symbol, volume),
        spreadMinor: spreadValueMinor(spec, volume, at, live.bidPoints + live.askPoints, side === 'buy'),
        seenOpenIds: open.map((p) => p.id).sort(), floatingMinor: v.floating, maxOpen: MAX_OPEN_PER_ACCOUNT,
        maxNetCentilots: acct.kind === 'real' ? this.cfg.houseLimitCentilots?.(sym.symbol) ?? null : null, book,
      });
      if (r === 'changed') continue; // another order on this account landed first: value the account again
      if (r === 'not_found') return fail('account');
      if (r === 'margin') return fail('margin');
      if (r === 'too_many') return fail('tooMany');
      if (r === 'exposure') return fail('exposure');
      return { ok: true as const, position: r.position, created: r.created };
    }
    return fail('busy');
  }

  /**
   * Margin preview for the order form: how much margin a market order would use now, and the free margin left.
   * Read only, never trades; valued at the last shown quote (the real order is checked again at execution).
   */
  /**
   * Read only. With stopLoss / takeProfit it also says what closing there would make or lose (account minor units,
   * same maths as a real close) — the order form shows it and the risk calculator sizes the volume from it.
   */
  async preview(userId: string, a: TradeAccount | null, raw: { symbol: unknown; side: unknown; volume: unknown; stopLoss?: unknown; takeProfit?: unknown; price?: unknown }): Promise<{ ok: true; marginMinor: string; freeAfterMinor: string; enough: boolean; slMinor?: string; tpMinor?: string } | Fail> {
    if (!a || a.userId !== userId || a.status !== 'active') return fail('account');
    const side = sideOf(raw.side) ?? 'buy';
    const volume = parseVolume(raw.volume);
    if (volume === null) return fail('volume');
    const sym = typeof raw.symbol === 'string' ? (await this.cfg.prices.symbols()).find((s) => s.symbol === raw.symbol) : undefined;
    if (!sym) return fail('symbol');
    if (!volumeFits(volume, sym.spec)) return fail('volumeSymbol');
    const spec = this.spec(a, sym);
    if (!spec) return fail('currency');
    const [open, quotes] = await Promise.all([this.cfg.repo.openPositions(userId, a.id), this.cfg.prices.quotes()]);
    const raw0 = quotes.get(sym.symbol);
    if (!raw0 || raw0.stale) return fail('noPrice');
    const q = this.qa(a, sym.symbol, raw0);
    const v = this.value(a, open, quotes);
    if (!v.priced) return fail('noPrice');
    const margin = marginMinor(spec, volume, openPrice(side, q), leverageFor(a.leverage, sym.category, sym.spec?.maxLeverage));
    const balance = await this.cfg.repo.balance(a.id, a.kind);
    const freeAfter = balance + v.floating - v.used - margin;
    const out: { ok: true; marginMinor: string; freeAfterMinor: string; enough: boolean; slMinor?: string; tpMinor?: string } = { ok: true, marginMinor: margin.toString(), freeAfterMinor: freeAfter.toString(), enough: freeAfter >= 0n };
    const sl = this.parseLevel(raw.stopLoss, sym.digits);
    const tp = this.parseLevel(raw.takeProfit, sym.digits);
    if (sl === 'bad') return fail('sl');
    if (tp === 'bad') return fail('tp');
    // A pending order's price (risk calculator for pending orders): stop loss / take profit are counted from it.
    const entry = this.parseLevel(raw.price, sym.digits);
    if (entry === 'bad') return fail('price');
    const at = entry ?? openPrice(side, q);
    if (sl !== null) out.slMinor = profitMinor(spec, side, volume, at, sl).toString();
    if (tp !== null) out.tpMinor = profitMinor(spec, side, volume, at, tp).toString();
    return out;
  }

  /* ---------------- Pending orders ---------------- */

  /**
   * Places a Buy/Sell Limit or Stop order. The kind comes from where the price sits against the market now:
   * buy below the ask = Buy Limit, above = Buy Stop; sell above the bid = Sell Limit, below = Sell Stop.
   * Stop loss and take profit are checked against the order's own price.
   */
  async placePending(userId: string, a: TradeAccount | null, raw: { symbol: unknown; side: unknown; volume: unknown; price: unknown; stopLoss?: unknown; takeProfit?: unknown; idempotencyKey: unknown }) {
    const g = await this.gate(a, userId);
    if (g) return g;
    const acct = a!;
    if (!goodKey(raw.idempotencyKey)) return fail('busy');
    const side = sideOf(raw.side);
    if (!side) return fail('side');
    const volume = parseVolume(raw.volume);
    if (volume === null) return fail('volume');
    const sym = typeof raw.symbol === 'string' ? (await this.cfg.prices.symbols()).find((s) => s.symbol === raw.symbol) : undefined;
    if (!sym || sym.trade !== 'open') return fail('symbol');
    if (!volumeFits(volume, sym.spec)) return fail('volumeSymbol');
    if (!(await this.isOpen(sym.symbol))) return fail('closed');
    if (!this.spec(acct, sym)) return fail('currency');
    const price = parsePrice(raw.price, sym.digits);
    if (price === null) return fail('price');
    const sl = this.parseLevel(raw.stopLoss, sym.digits);
    const tp = this.parseLevel(raw.takeProfit, sym.digits);
    if (sl === 'bad' || tp === 'bad') return fail('price');
    const live = (await this.cfg.prices.quotes()).get(sym.symbol);
    if (!live || live.stale) return fail('noPrice');
    const q = this.qa(acct, sym.symbol, live);
    const ref = side === 'buy' ? q.askPoints : q.bidPoints;
    if (price === ref) return fail('pendingPrice');
    const kind: 'limit' | 'stop' = side === 'buy' ? (price < ref ? 'limit' : 'stop') : (price > ref ? 'limit' : 'stop');
    const lv = levelsOk(side, price, sl, tp);
    if (lv !== 'ok') return fail(lv);
    if (this.cfg.allowOrder && !(await this.cfg.allowOrder(userId))) return fail('rate');
    const r = await this.cfg.repo.placePending({
      userId, tradingAccountId: acct.id, symbol: sym.symbol, side, kind, volume, digits: sym.digits, pricePoints: price,
      stopLossPoints: sl, takeProfitPoints: tp, placeKey: `place:${userId}:${raw.idempotencyKey}`, maxPending: MAX_PENDING_PER_ACCOUNT,
    });
    if (r === 'not_found') return fail('account');
    if (r === 'too_many') return fail('tooManyPending');
    return { ok: true as const, order: pendingView(r.order), created: r.created };
  }

  /** Waiting orders and the last finished ones of one of the owner's accounts. */
  async orders(userId: string, a: TradeAccount | null): Promise<{ ok: true; pending: PendingView[]; done: PendingView[] } | Fail> {
    if (!a || a.userId !== userId) return fail('account');
    const [p, d] = await Promise.all([this.cfg.repo.pendingOrders(userId, a.id, 'pending'), this.cfg.repo.pendingOrders(userId, a.id, 'done', 20)]);
    return { ok: true, pending: p.map(pendingView), done: d.map(pendingView) };
  }

  async cancelPending(userId: string, a: TradeAccount | null, raw: { orderId: unknown }) {
    if (!a || a.userId !== userId || a.status !== 'active') return fail('account');
    const o = await this.cfg.repo.getPending(userId, String(raw.orderId ?? ''));
    if (!o || o.tradingAccountId !== a.id) return fail('notPending');
    const c = await this.cfg.repo.cancelPending(userId, o.id);
    return c ? { ok: true as const, order: pendingView(c) } : fail('notPending');
  }

  async modifyPending(userId: string, a: TradeAccount | null, raw: { orderId: unknown; stopLoss?: unknown; takeProfit?: unknown }) {
    const g = await this.gate(a, userId);
    if (g) return g;
    const o = await this.cfg.repo.getPending(userId, String(raw.orderId ?? ''));
    if (!o || o.status !== 'pending' || o.tradingAccountId !== a!.id) return fail('notPending');
    const sl = this.parseLevel(raw.stopLoss, o.digits);
    const tp = this.parseLevel(raw.takeProfit, o.digits);
    if (sl === 'bad' || tp === 'bad') return fail('price');
    const lv = levelsOk(o.side, o.pricePoints, sl, tp);
    if (lv !== 'ok') return fail(lv);
    const m = await this.cfg.repo.modifyPending(userId, o.id, sl, tp);
    return m ? { ok: true as const, order: pendingView(m) } : fail('notPending');
  }

  /**
   * Fills pending orders whose level the market reached: a normal market order at the server's price, with the key
   * 'pending:<order id>' (so two sweeps never open two trades), then pending -> filled. An order that can never fill
   * as asked (no margin, account gone, house cap, levels) becomes failed; a missing price or a pause leaves it waiting.
   */
  async fillPending(accountFor: (tradingAccountId: string) => Promise<TradeAccount | null>, only?: { tradingAccountId: string; userId: string }): Promise<{ filled: number; failed: number }> {
    const list = only ? await this.cfg.repo.pendingOrders(only.userId, only.tradingAccountId, 'pending') : await this.cfg.repo.allPending();
    if (!list.length) return { filled: 0, failed: 0 };
    const quotes = await this.cfg.prices.quotes();
    let filled = 0, failed = 0;
    for (const o of list) {
      const q = quotes.get(o.symbol);
      if (!q || q.stale) continue;
      const a = await accountFor(o.tradingAccountId);
      if (!a || a.userId !== o.userId || a.status !== 'active') { if (await this.cfg.repo.finishPending(o.id, { status: 'failed', reason: 'account' })) failed++; continue; }
      if (!pendingHit(o, this.qa(a, o.symbol, q))) continue;
      const r = await this.openWith(o.userId, a, {
        symbol: o.symbol, side: o.side, volume: formatVolume(o.volume),
        stopLoss: o.stopLossPoints === null ? '' : pointsText(o.stopLossPoints, o.digits), takeProfit: o.takeProfitPoints === null ? '' : pointsText(o.takeProfitPoints, o.digits),
      }, `pending:${o.id}`, false);
      if (r.ok) { if (await this.cfg.repo.finishPending(o.id, { status: 'filled', positionId: r.position.id })) filled++; continue; }
      if (RETRY_CODES.has(r.code)) continue;
      if (await this.cfg.repo.finishPending(o.id, { status: 'failed', reason: r.code })) failed++;
    }
    return { filled, failed };
  }

  /** New stop loss / take profit (empty = none) for an open trade of the owner. */
  async modify(userId: string, a: TradeAccount | null, raw: { positionId: unknown; stopLoss?: unknown; takeProfit?: unknown }) {
    const g = await this.gate(a, userId);
    if (g) return g;
    const p = await this.cfg.repo.get(userId, String(raw.positionId ?? ''));
    if (!p || p.status !== 'open' || p.tradingAccountId !== a!.id) return fail('notOpen');
    const sl = this.parseLevel(raw.stopLoss, p.digits);
    const tp = this.parseLevel(raw.takeProfit, p.digits);
    if (sl === 'bad' || tp === 'bad') return fail('price');
    const live = (await this.cfg.prices.quotes()).get(p.symbol);
    if (!live || live.stale) return fail('noPrice');
    const q = this.qa(a!, p.symbol, live);
    const lv = levelsOk(p.side, closePrice(p.side, q), sl, tp);
    if (lv !== 'ok') return fail(lv);
    const m = await this.cfg.repo.modify(userId, p.id, sl, tp);
    return m ? { ok: true as const, position: m } : fail('notOpen');
  }

  /** Closes an open trade of the owner at the server's price. */
  async close(userId: string, a: TradeAccount | null, raw: { positionId: unknown; idempotencyKey: unknown }) {
    const g = await this.gate(a, userId);
    if (g) return g;
    if (!goodKey(raw.idempotencyKey)) return fail('busy');
    const p = await this.cfg.repo.get(userId, String(raw.positionId ?? ''));
    if (!p || p.tradingAccountId !== a!.id) return fail('notOpen');
    if (p.status === 'open' && !(await this.isOpen(p.symbol))) return fail('closed');
    const key = `close:${userId}:${raw.idempotencyKey}`;
    const r = await this.closeAt(a!, p, userId, key, 'client');
    if (r === 'market') {
      const px = await this.cfg.prices.tradeCheck(p.symbol, 'close');
      return { ok: false as const, code: 'market' as const, message: px.ok ? TRADE_MESSAGES.noPrice : px.message };
    }
    return r ? { ok: true as const, position: r } : fail('notOpen');
  }

  private async closeAt(a: TradeAccount, p: Position, userId: string | null, key: string, reason: CloseReason, retried = false, desk?: { closedBy: string; closeRequestId: string }): Promise<Position | null | 'market'> {
    if (!(await this.isOpen(p.symbol))) return 'market'; // closed market: no tradable price
    const live = await this.cfg.prices.tradeCheck(p.symbol, 'close');
    if (!live.ok) return 'market';
    const px = this.qa(a, p.symbol, live);
    const at = closePrice(p.side, px);
    const spec = this.specOf(a, p);
    // The saved result is net of the round-turn commission (account types Raw spread and Zero) and the swap so far.
    const net = profitMinor(spec, p.side, p.volume, p.openPricePoints, at) - this.feeOf(a, p) + p.swapMinor;
    const input = { positionId: p.id, userId, closeKey: key, closePricePoints: at, closeRate: rateText(spec, at), reason, profitMinor: net, swapMinor: p.swapMinor,
      spreadMinor: spreadValueMinor(spec, p.volume, at, live.bidPoints + live.askPoints, p.side === 'sell'), commissionMinor: this.feeOf(a, p), ...desk };
    const done = await this.closeWith(a, p, input);
    if (done || retried) return done;
    // A rollover may have added swap since `p` was read: read the trade again and try once more.
    const fresh = await this.cfg.repo.get(p.userId, p.id);
    return fresh && fresh.status === 'open' && fresh.swapMinor !== p.swapMinor ? this.closeAt(a, fresh, userId, key, reason, true, desk) : done;
  }
  private async closeWith(a: TradeAccount, p: Position, input: CloseInput): Promise<Position | null> {
    if (p.accountKind === 'demo') return this.cfg.repo.closeDemo(input);
    if (!this.cfg.ledger) return null;
    await this.cfg.ledger.ensureTradingPnl(a.currency);
    const r = await this.cfg.ledger.closeTradeReal(input);
    return r ? (await this.cfg.repo.get(p.userId, p.id)) : null;
  }

  /**
   * Dealing desk (Step 8): closes one customer trade at the market price, as the customer would close it (same quote,
   * spread, commission, swap and ledger statement). Only for a request an admin approved that was executed: the database
   * checks the request names this trade and the staff member (migration 0032). Safe to repeat: the close key is the
   * request's. 'market' = closed market or no fresh price (the request can be run again later).
   */
  async adminClose(accountFor: (tradingAccountId: string) => Promise<TradeAccount | null>, positionId: string, desk: { closedBy: string; closeRequestId: string }):
    Promise<{ ok: true; position: Position; already: boolean } | { ok: false; code: 'notOpen' | 'account' | 'market' }> {
    const p = await this.cfg.repo.byId(positionId);
    if (!p) return { ok: false, code: 'notOpen' };
    const key = `admin:${desk.closeRequestId}`;
    if (p.status === 'closed') {
      const mine = p.closeReason === 'admin' && p.closedBy === desk.closedBy && (await this.cfg.repo.closedWithKey(p.id, key));
      return mine ? { ok: true, position: p, already: true } : { ok: false, code: 'notOpen' };
    }
    const a = await accountFor(p.tradingAccountId);
    if (!a || a.userId !== p.userId) return { ok: false, code: 'account' };
    if (a.kind === 'real' && !this.cfg.ledger) return { ok: false, code: 'account' };
    const r = await this.closeAt(a, p, null, key, 'admin', false, desk);
    if (r === 'market') return { ok: false, code: 'market' };
    return r ? { ok: true, position: r, already: false } : { ok: false, code: 'notOpen' };
  }

  /**
   * Dealing desk view (Step 8): every open trade with its current close price and floating result (net of commission
   * and swap, as the customer sees it). Staff only; read only. `priced` false when a symbol has no fresh price.
   */
  async deskBook(accountFor: (tradingAccountId: string) => Promise<TradeAccount | null>, limit = 2_000): Promise<{ rows: DeskRow[]; priced: boolean; truncated: boolean }> {
    const quotes = await this.cfg.prices.quotes();
    const rows: DeskRow[] = [];
    let priced = true, truncated = false;
    for (const item of await this.cfg.repo.accountsWithOpen()) {
      if (rows.length >= limit) { truncated = true; break; }
      const a = await accountFor(item.tradingAccountId);
      if (!a || a.userId !== item.userId) continue;
      const open = await this.cfg.repo.openPositions(item.userId, a.id);
      const v = this.value(a, open, quotes);
      if (!v.priced) priced = false;
      for (const p of open) {
        const e = v.each.get(p.id);
        rows.push({ position: p, accountNumber: a.number, nowPoints: e?.now ?? null, pnlMinor: e?.pnl ?? null });
      }
    }
    return { rows: rows.slice(0, limit), priced, truncated };
  }

  /**
   * Swap rollover (Step 5): notes today's 22:00 UTC rollover once it has happened (only within ROLLOVER_GRACE_MS, so a
   * rollover the servers missed is never charged late), then charges every trade that was open before a noted
   * rollover of the last few days and has no swap for it yet. One statement per trade, once per trade per day.
   */
  async rollover(accountFor: (tradingAccountId: string) => Promise<TradeAccount | null>, only?: { tradingAccountId: string; userId: string }): Promise<{ charged: number }> {
    if (!this.cfg.swaps) return { charged: 0 };
    const now = (this.cfg.now ?? Date.now)();
    // At most every 20 seconds per account (terminal) or for all accounts (worker): sweep runs every second.
    const memo = only?.tradingAccountId ?? '*';
    if (now - (this.rolledAt.get(memo) ?? -Infinity) < 20_000) return { charged: 0 };
    if (this.rolledAt.size > 10_000) this.rolledAt.clear();
    this.rolledAt.set(memo, now);
    const last = lastRollover(now);
    if (now - last.at <= ROLLOVER_GRACE_MS) await this.cfg.repo.noteRollover(last.day);
    const since = new Date(last.at - ROLLOVER_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
    const accounts = new Map<string, TradeAccount | null>();
    let charged = 0;
    for (const day of await this.cfg.repo.rolloverDays(since, last.day)) {
      const at = rolloverAt(day);
      const weekday = new Date(at).getUTCDay();
      for (const p of await this.cfg.repo.unswapped(day, new Date(at).toISOString(), only)) {
        if (!accounts.has(p.tradingAccountId)) accounts.set(p.tradingAccountId, await accountFor(p.tradingAccountId));
        const a = accounts.get(p.tradingAccountId);
        if (!a || a.userId !== p.userId) continue;
        const rate = await this.cfg.swaps.rateFor(p.symbol);
        const nights = rate ? nightsOn(rate, weekday) : 0;
        const bp = rate ? (p.side === 'buy' ? rate.longBp : rate.shortBp) : 0;
        const reason = a.swapFree ? 'swap_free' : nights ? 'charged' : 'no_rollover';
        const amount = reason === 'charged' ? swapAmount(this.specOf(a, p), p.side, p.volume, p.openPricePoints, rate!, nights) : 0n;
        if (await this.cfg.repo.chargeSwap({ positionId: p.id, day, amountMinor: amount, nights: reason === 'charged' ? nights : 0, rateBp: bp, reason })) charged++;
      }
    }
    return { charged };
  }

  /**
   * Server sweep (worker and every terminal refresh): closes trades whose stop loss or take profit was reached, then
   * stops out accounts whose equity fell to the stop-out level (largest loss first, one at a time).
   * `accountFor` resolves an account by id for the system (no customer session).
   */
  async sweep(accountFor: (tradingAccountId: string) => Promise<TradeAccount | null>, only?: { tradingAccountId: string; userId: string }): Promise<{ closed: number }> {
    await this.fillPending(accountFor, only);
    await this.rollover(accountFor, only);
    const list = only ? [{ ...only, kind: 'demo' as const }] : await this.cfg.repo.accountsWithOpen();
    let closed = 0;
    for (const item of list) {
      const a = await accountFor(item.tradingAccountId);
      if (!a || a.userId !== item.userId) continue;
      let open = await this.cfg.repo.openPositions(item.userId, a.id);
      if (!open.length) continue;
      let quotes = await this.cfg.prices.quotes();
      for (const p of open) {
        const live = quotes.get(p.symbol);
        if (!live || live.stale) continue;
        const q = this.qa(a, p.symbol, live);
        const why = hit(p.side, closePrice(p.side, q), p.stopLossPoints, p.takeProfitPoints);
        if (!why) continue;
        const r = await this.closeAt(a, p, null, `sys:${why}:${p.id}`, why);
        if (r && r !== 'market') closed++;
      }
      // Stop-out: re-value after the closes above; close the biggest loser until the account is safe.
      for (let guard = 0; guard < MAX_OPEN_PER_ACCOUNT; guard++) {
        open = await this.cfg.repo.openPositions(item.userId, a.id);
        if (!open.length) break;
        quotes = await this.cfg.prices.quotes();
        const v = this.value(a, open, quotes);
        const balance = await this.cfg.repo.balance(a.id, a.kind);
        if (!stoppedOut(balance + v.floating, v.used, a.stopOutPercent)) break;
        const tradable: Position[] = [];
        for (const p of open) if (v.each.get(p.id)?.pnl !== null && (await this.isOpen(p.symbol))) tradable.push(p);
        const worst = tradable.sort((x, y) => (v.each.get(x.id)!.pnl! < v.each.get(y.id)!.pnl! ? -1 : 1))[0];
        if (!worst) break;
        const r = await this.closeAt(a, worst, null, `sys:stop_out:${worst.id}`, 'stop_out');
        if (!r || r === 'market') break;
        closed++;
      }
    }
    return { closed };
  }
}
