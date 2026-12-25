/**
 * Market settings, edited in the Admin CMS: which symbols customers see, where each price comes from, the markup and
 * minimum spread, and the trading switches (whole market and per symbol).
 *
 *  - Stored in PostgreSQL (`market_symbols`, `market_settings`); every change and its history are written by one
 *    database function call (`market_symbol_save`, `market_settings_save`). History is append-only.
 *  - Sites read the settings at most every `ttlMs` (3 s): a change is live within seconds, no restart.
 *  - Fail safe: when the settings cannot be read and nothing was read before, trading counts as PAUSED.
 */
export type Query = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

export const CATEGORIES = ['crypto', 'forex', 'metals', 'energy', 'indices', 'stocks'] as const;
export type Category = (typeof CATEGORIES)[number];
export const TRADE_MODES = ['open', 'close_only', 'paused'] as const;
export type TradeMode = (typeof TRADE_MODES)[number];

export interface SymbolConfig {
  symbol: string; name: string; category: Category; provider: string; sourceSymbol: string; digits: number;
  markupPoints: number; minSpreadPoints: number; enabled: boolean; tradeMode: TradeMode; sortOrder: number;
}
export interface MarketSettings { tradingPaused: boolean; pauseReason: string | null; staleAfterMs: number; maxJumpBp: number }
export interface MarketState { symbols: SymbolConfig[]; settings: MarketSettings; ok: boolean; at: number }
export interface HistoryRow { id: string; target: string; oldRow: Record<string, unknown> | null; newRow: Record<string, unknown>; reason: string | null; staffId: string; at: Date }

export const MARKET_MESSAGES = {
  symbol: 'Symbol: 3–12 capital letters or digits, like BTCUSD.',
  name: 'Name: 2–60 characters, no < or >.',
  category: 'Choose a category.',
  provider: 'Choose a price provider.',
  source: 'Provider symbol: 2–20 capital letters or digits, like BTCUSDT.',
  digits: 'Digits: a whole number from 0 to 8.',
  markup: 'Markup: whole points from 0 to 100,000,000.',
  minSpread: 'Minimum spread: whole points from 0 to 100,000,000.',
  mode: 'Choose how trading works for this symbol.',
  sort: 'Order: a whole number from 0 to 10,000.',
  reason: 'Write a reason (3–300 characters).',
  stale: 'Delay limit: 2,000 to 60,000 milliseconds.',
  jump: 'Jump limit: 50 to 5,000 basis points.',
  same: 'Nothing changed.',
  exists: 'This symbol already exists. Edit it instead.',
  missing: 'This symbol does not exist.',
} as const;

/** The shipped symbols (same as migrations 0012, 0046, 0055, 0056 and 0059). Used only when the site runs without a database. */
export const DEFAULT_SYMBOLS: readonly SymbolConfig[] = [
  ['BTCUSD', 'Bitcoin / US Dollar', 'crypto', 'binance', 'BTCUSDT', 2, 0, true, 10],
  ['ETHUSD', 'Ethereum / US Dollar', 'crypto', 'binance', 'ETHUSDT', 2, 0, true, 20],
  ['BNBUSD', 'BNB / US Dollar', 'crypto', 'binance', 'BNBUSDT', 2, 0, true, 30],
  ['SOLUSD', 'Solana / US Dollar', 'crypto', 'binance', 'SOLUSDT', 2, 0, true, 40],
  ['XRPUSD', 'XRP / US Dollar', 'crypto', 'binance', 'XRPUSDT', 4, 0, true, 50],
  ['DOGEUSD', 'Dogecoin / US Dollar', 'crypto', 'binance', 'DOGEUSDT', 5, 0, true, 60],
  ['ADAUSD', 'Cardano / US Dollar', 'crypto', 'binance', 'ADAUSDT', 4, 0, true, 70],
  ['LTCUSD', 'Litecoin / US Dollar', 'crypto', 'binance', 'LTCUSDT', 2, 0, true, 80],
  ['EURUSD', 'Euro / US Dollar', 'forex', 'binance', 'EURUSDT', 5, 0, true, 100],
  ['GBPUSD', 'British Pound / US Dollar', 'forex', 'hyperliquid', 'GBP', 5, 3, true, 110],
  ['USDJPY', 'US Dollar / Japanese Yen', 'forex', 'hyperliquid', 'JPY', 3, 3, true, 120],
  ['XAUUSD', 'Gold / US Dollar', 'metals', 'binance_futures', 'XAUUSDT', 2, 0, true, 200],
  ['XAGUSD', 'Silver / US Dollar', 'metals', 'binance_futures', 'XAGUSDT', 3, 0, true, 210],
  ['XPTUSD', 'Platinum / US Dollar', 'metals', 'binance_futures', 'XPTUSDT', 2, 0, true, 220],
  ['XPDUSD', 'Palladium / US Dollar', 'metals', 'binance_futures', 'XPDUSDT', 2, 0, true, 230],
  ['XCUUSD', 'Copper / US Dollar', 'metals', 'binance_futures', 'COPPERUSDT', 4, 0, true, 240],
  ['USOIL', 'Crude Oil', 'energy', 'binance_futures', 'CLUSDT', 2, 3, true, 300],
  ['UKOIL', 'Brent Crude Oil', 'energy', 'binance_futures', 'BZUSDT', 2, 3, true, 310],
  ['XNGUSD', 'Natural Gas / US Dollar', 'energy', 'binance_futures', 'NATGASUSDT', 3, 3, true, 320],
].map(([symbol, name, category, provider, sourceSymbol, digits, minSpreadPoints, enabled, sortOrder]) => Object.freeze({
  symbol, name, category, provider, sourceSymbol, digits, markupPoints: 0, minSpreadPoints, enabled, tradeMode: 'open', sortOrder,
} as SymbolConfig)).concat(([
  // 0059: crypto crosses, chart only (a USD account cannot settle BTC- or USDT-quoted trades).
  ['BTCUSDT', 'Bitcoin / Tether', 'crypto', 'binance', 'BTCUSDT', 2, 0, true, 15],
  ['ETHBTC', 'Ethereum / Bitcoin', 'crypto', 'binance', 'ETHBTC', 5, 0, true, 25],
] as const).map(([symbol, name, category, provider, sourceSymbol, digits, minSpreadPoints, enabled, sortOrder]) => Object.freeze({
  symbol, name, category, provider, sourceSymbol, digits, markupPoints: 0, minSpreadPoints, enabled, tradeMode: 'close_only', sortOrder,
} as SymbolConfig)));
export const DEFAULT_SETTINGS: MarketSettings = Object.freeze({ tradingPaused: false, pauseReason: null, staleAfterMs: 5_000, maxJumpBp: 1_000 });

const SYMBOL = /^[A-Z0-9]{3,12}$/;
const SOURCE = /^[A-Z0-9]{2,20}$/;
const HIDDEN = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;
const int = (v: unknown, min: number, max: number): number | null => {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim().replace(/,/g, '') : '';
  if (!/^\d{1,10}$/.test(s)) return null;
  const n = Number(s);
  return n >= min && n <= max ? n : null;
};
const bool = (v: unknown) => v === true || v === 'true' || v === 'on' || v === '1';
const text = (v: unknown) => (typeof v === 'string' ? v.normalize('NFC').trim() : '');

function rowToSymbol(r: Record<string, unknown>): SymbolConfig {
  return {
    symbol: String(r.symbol), name: String(r.name), category: String(r.category) as Category, provider: String(r.provider),
    sourceSymbol: String(r.source_symbol), digits: Number(r.digits), markupPoints: Number(r.markup_points), minSpreadPoints: Number(r.min_spread_points),
    enabled: r.enabled === true || r.enabled === 't', tradeMode: String(r.trade_mode) as TradeMode, sortOrder: Number(r.sort_order),
  };
}

export class MarketConfigService {
  private cache: MarketState | null = null;
  private loading: Promise<MarketState> | null = null;
  constructor(private readonly cfg: { query: Query | null; providers: readonly string[]; ttlMs?: number; now?: () => number }) {}
  private get now() { return this.cfg.now?.() ?? Date.now(); }
  get providers() { return this.cfg.providers; }

  /** Current settings (cached ttlMs, one database read at a time). Never throws. */
  async state(): Promise<MarketState> {
    if (!this.cfg.query) return { symbols: [...DEFAULT_SYMBOLS], settings: DEFAULT_SETTINGS, ok: true, at: this.now };
    if (this.cache && this.now - this.cache.at < (this.cfg.ttlMs ?? 3_000)) return this.cache;
    this.loading ??= (async () => {
      try {
        const q = this.cfg.query!;
        const [rows, set] = await Promise.all([
          q(`SELECT symbol, name, category, provider, source_symbol, digits, markup_points, min_spread_points, enabled, trade_mode, sort_order FROM market_symbols ORDER BY sort_order, symbol`, []),
          q(`SELECT trading_paused, pause_reason, stale_after_ms, max_jump_bp FROM market_settings WHERE id`, []),
        ]);
        const s = set[0];
        if (!s) throw new Error('market settings row missing');
        this.cache = {
          symbols: rows.map(rowToSymbol), ok: true, at: this.now,
          settings: { tradingPaused: s.trading_paused === true || s.trading_paused === 't', pauseReason: s.pause_reason == null ? null : String(s.pause_reason), staleAfterMs: Number(s.stale_after_ms), maxJumpBp: Number(s.max_jump_bp) },
        };
      } catch {
        // Keep the last good settings for prices, but trading pauses until the settings can be read again.
        this.cache = this.cache
          ? { ...this.cache, ok: false, at: this.now }
          : { symbols: [], settings: { ...DEFAULT_SETTINGS, tradingPaused: true, pauseReason: 'settings unavailable' }, ok: false, at: this.now };
      } finally { this.loading = null; }
      return this.cache!;
    })();
    return this.loading;
  }
  refresh() { this.cache = null; }

  /** Checks a symbol form. `existing` = the symbol being edited (its code cannot change). */
  check(input: Record<string, unknown>, existing?: SymbolConfig): { ok: true; value: SymbolConfig } | { ok: false; message: string } {
    const symbol = existing ? existing.symbol : text(input.symbol).toUpperCase();
    if (!SYMBOL.test(symbol)) return { ok: false, message: MARKET_MESSAGES.symbol };
    const name = text(input.name);
    if (name.length < 2 || name.length > 60 || /[<>]/.test(name) || HIDDEN.test(name)) return { ok: false, message: MARKET_MESSAGES.name };
    const category = text(input.category) as Category;
    if (!(CATEGORIES as readonly string[]).includes(category)) return { ok: false, message: MARKET_MESSAGES.category };
    const provider = text(input.provider);
    if (!this.cfg.providers.includes(provider)) return { ok: false, message: MARKET_MESSAGES.provider };
    const sourceSymbol = text(input.sourceSymbol).toUpperCase();
    if (!SOURCE.test(sourceSymbol)) return { ok: false, message: MARKET_MESSAGES.source };
    const digits = int(input.digits, 0, 8); if (digits === null) return { ok: false, message: MARKET_MESSAGES.digits };
    const markupPoints = int(input.markupPoints, 0, 100_000_000); if (markupPoints === null) return { ok: false, message: MARKET_MESSAGES.markup };
    const minSpreadPoints = int(input.minSpreadPoints, 0, 100_000_000); if (minSpreadPoints === null) return { ok: false, message: MARKET_MESSAGES.minSpread };
    const tradeMode = text(input.tradeMode) as TradeMode;
    if (!(TRADE_MODES as readonly string[]).includes(tradeMode)) return { ok: false, message: MARKET_MESSAGES.mode };
    const sortOrder = int(input.sortOrder, 0, 10_000); if (sortOrder === null) return { ok: false, message: MARKET_MESSAGES.sort };
    return { ok: true, value: { symbol, name, category, provider, sourceSymbol, digits, markupPoints, minSpreadPoints, enabled: bool(input.enabled), tradeMode, sortOrder } };
  }

  async get(symbol: string): Promise<SymbolConfig | null> {
    if (!this.cfg.query || !SYMBOL.test(symbol)) return null;
    const r = (await this.cfg.query(`SELECT symbol, name, category, provider, source_symbol, digits, markup_points, min_spread_points, enabled, trade_mode, sort_order FROM market_symbols WHERE symbol = $1`, [symbol]))[0];
    return r ? rowToSymbol(r) : null;
  }

  /** Add (mode 'add') or change (mode 'edit') a symbol. Change + history in one database call. */
  async save(staffId: string, mode: 'add' | 'edit', input: Record<string, unknown>, reason?: string): Promise<{ ok: true; changed: boolean; value: SymbolConfig } | { ok: false; message: string }> {
    if (!this.cfg.query) return { ok: false, message: 'The market settings need the database.' };
    const existing = mode === 'edit' ? await this.get(text(input.symbol).toUpperCase()) : null;
    if (mode === 'edit' && !existing) return { ok: false, message: MARKET_MESSAGES.missing };
    const c = this.check(input, existing ?? undefined);
    if (!c.ok) return c;
    if (mode === 'add' && (await this.get(c.value.symbol))) return { ok: false, message: MARKET_MESSAGES.exists };
    const why = text(reason).slice(0, 300) || null;
    const v = c.value;
    const rows = await this.cfg.query(`SELECT market_symbol_save($1::jsonb, $2::uuid, $3) AS changed`, [JSON.stringify({
      symbol: v.symbol, name: v.name, category: v.category, provider: v.provider, source_symbol: v.sourceSymbol, digits: v.digits,
      markup_points: v.markupPoints, min_spread_points: v.minSpreadPoints, enabled: v.enabled, trade_mode: v.tradeMode, sort_order: v.sortOrder,
    }), staffId, why]);
    this.refresh();
    return { ok: true, changed: rows[0]?.changed === true || rows[0]?.changed === 't', value: v };
  }

  /** Quick switches from the list: shown on/off, trading mode. */
  async quick(staffId: string, symbol: string, change: { enabled?: boolean; tradeMode?: TradeMode }, reason?: string) {
    const cur = await this.get(symbol);
    if (!cur) return { ok: false as const, message: MARKET_MESSAGES.missing };
    return this.save(staffId, 'edit', { ...cur, ...change }, reason);
  }

  /** Whole-market switches. Pausing needs a reason (customers and staff see it). */
  async saveSettings(staffId: string, input: { tradingPaused: boolean; reason?: unknown; staleAfterMs?: unknown; maxJumpBp?: unknown }): Promise<{ ok: true; changed: boolean } | { ok: false; message: string }> {
    if (!this.cfg.query) return { ok: false, message: 'The market settings need the database.' };
    const cur = (await this.state()).settings;
    const reason = text(input.reason);
    if (input.tradingPaused && (reason.length < 3 || reason.length > 300 || /[<>]/.test(reason) || HIDDEN.test(reason))) return { ok: false, message: MARKET_MESSAGES.reason };
    const stale = input.staleAfterMs === undefined ? cur.staleAfterMs : int(input.staleAfterMs, 2_000, 60_000);
    if (stale === null) return { ok: false, message: MARKET_MESSAGES.stale };
    const jump = input.maxJumpBp === undefined ? cur.maxJumpBp : int(input.maxJumpBp, 50, 5_000);
    if (jump === null) return { ok: false, message: MARKET_MESSAGES.jump };
    const rows = await this.cfg.query(`SELECT market_settings_save($1, $2, $3, $4, $5::uuid) AS changed`, [input.tradingPaused, reason || null, stale, jump, staffId]);
    this.refresh();
    return { ok: true, changed: rows[0]?.changed === true || rows[0]?.changed === 't' };
  }

  async history(target: string | null, limit = 30): Promise<HistoryRow[]> {
    if (!this.cfg.query) return [];
    const lim = Math.min(Math.max(limit, 1), 200);
    const rows = target
      ? await this.cfg.query(`SELECT id, target, old_row, new_row, reason, staff_id, at FROM market_history WHERE target = $1 ORDER BY id DESC LIMIT $2`, [target, lim])
      : await this.cfg.query(`SELECT id, target, old_row, new_row, reason, staff_id, at FROM market_history ORDER BY id DESC LIMIT $1`, [lim]);
    const js = (v: unknown) => (v == null ? null : typeof v === 'string' ? (JSON.parse(v) as Record<string, unknown>) : (v as Record<string, unknown>));
    return rows.map((r) => ({ id: String(r.id), target: String(r.target), oldRow: js(r.old_row), newRow: js(r.new_row)!, reason: r.reason == null ? null : String(r.reason), staffId: String(r.staff_id), at: new Date(String(r.at)) }));
  }
}
