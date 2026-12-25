/**
 * Account types, loaded from config (not hard-coded in screens).
 * Numbers are display values for the client; the trading server (Phase 12) is the source of
 * truth for live trading conditions. Spreads are "from" values in pips, as decimal strings.
 */
/** 'helogen' = Helogen Terminal (web, recommended); MT5 / MT4 are kept for the MetaTrader bridge (Phase 12). */
// MetaTrader 4 removed (owner, 2026-12-13): only the Helogen Terminal and MetaTrader 5.
export type Platform = 'helogen' | 'mt5';
export const PLATFORMS: readonly Platform[] = ['helogen', 'mt5'];
export type AccountKind = 'real' | 'demo';

export interface AccountType {
  id: string;
  name: string;
  /** One short line, plain words. */
  summary: string;
  /** Who it suits, plain words. */
  bestFor: string;
  spreadFromPips: string;
  /** Commission per lot per side, in minor units of the account currency (0 = none). */
  commissionPerLotCents: number;
  /** "From" commission (Zero: the commission varies by symbol, this is the lowest). */
  commissionFrom?: boolean;
  /** Spread charged on this type, as a percent of the market spread (100 = as quoted; 0 = raw, bid = ask at mid). */
  spreadPercent: number;
  /** Shown group in the account picker. */
  group: 'standard' | 'professional';
  recommended?: boolean;
  /** Minimum first deposit, in USD cents. */
  minDepositCents: number;
  leverageOptions: readonly number[];
  maxLeverage: number;
  marginCallPercent: number;
  stopOutPercent: number;
  platforms: readonly Platform[];
  currencies: readonly string[];
  /** Cent accounts show balances in cents of the currency (USC). */
  cent?: boolean;
  /** Only available as real (or only demo). Undefined = both. */
  kinds?: readonly AccountKind[];
}

/** Leverage list as shown in the picker (highest first in the screen). Any whole number from 1 to maxLeverage is also allowed (Custom). */
const LEVERAGE_ALL = [2, 20, 50, 100, 200, 400, 500, 600, 800, 1000, 2000] as const;
/** Currencies the ledger, deposits and the trade engine can run today. */
const MAIN_CURRENCIES = ['USD', 'EUR', 'GBP', 'AED', 'INR', 'JPY'] as const;
/** Commission is charged in the account currency, so commission types use currencies where cents make sense. */
const COMMISSION_CURRENCIES = ['USD', 'EUR', 'GBP'] as const;
export const CURRENCY_NAMES: Record<string, string> = { USD: 'United States Dollar', EUR: 'Euro', GBP: 'British Pound', AED: 'UAE Dirham', INR: 'Indian Rupee', JPY: 'Japanese Yen' };

export const ACCOUNT_TYPES: readonly AccountType[] = [
  {
    id: 'standard', name: 'Standard', group: 'standard', recommended: true, summary: 'Low minimum deposit with no commission. Made for all traders.', bestFor: 'Most traders',
    spreadFromPips: '0.2', spreadPercent: 100, commissionPerLotCents: 0, minDepositCents: 1000,
    leverageOptions: LEVERAGE_ALL, maxLeverage: 2000, marginCallPercent: 60, stopOutPercent: 0,
    platforms: PLATFORMS, currencies: MAIN_CURRENCIES,
  },
  {
    id: 'cent', name: 'Standard Cent', group: 'standard', summary: 'Smaller lots, lower risk. Great for practicing.', bestFor: 'New traders',
    spreadFromPips: '0.3', spreadPercent: 130, commissionPerLotCents: 0, minDepositCents: 1000,
    leverageOptions: LEVERAGE_ALL, maxLeverage: 2000, marginCallPercent: 60, stopOutPercent: 0,
    platforms: PLATFORMS, currencies: ['USD'], cent: true, kinds: ['real'],
  },
  {
    id: 'pro', name: 'Pro', group: 'professional', summary: 'Instant or market execution with tighter spreads and no commission.', bestFor: 'Experienced traders',
    spreadFromPips: '0.1', spreadPercent: 60, commissionPerLotCents: 0, minDepositCents: 20000,
    leverageOptions: LEVERAGE_ALL, maxLeverage: 2000, marginCallPercent: 30, stopOutPercent: 0,
    platforms: PLATFORMS, currencies: MAIN_CURRENCIES,
  },
  {
    id: 'raw', name: 'Raw spread', group: 'professional', summary: 'Direct market pricing with fixed commission. Designed for experienced traders.', bestFor: 'Scalpers and algorithms',
    spreadFromPips: '0', spreadPercent: 15, commissionPerLotCents: 350, minDepositCents: 20000,
    leverageOptions: LEVERAGE_ALL, maxLeverage: 2000, marginCallPercent: 30, stopOutPercent: 0,
    platforms: PLATFORMS, currencies: COMMISSION_CURRENCIES,
  },
  {
    id: 'zero', name: 'Zero', group: 'professional', summary: 'Spreads from 0 pips on top instruments.', bestFor: 'News and short-term trading',
    spreadFromPips: '0', spreadPercent: 0, commissionPerLotCents: 5, commissionFrom: true, minDepositCents: 20000,
    leverageOptions: LEVERAGE_ALL, maxLeverage: 2000, marginCallPercent: 30, stopOutPercent: 0,
    platforms: PLATFORMS, currencies: COMMISSION_CURRENCIES,
  },
];

export const DEMO_BALANCE = { defaultUnits: 10_000, minUnits: 1, maxUnits: 1_000_000 } as const;
export const ACCOUNT_LIMITS = {
  realActive: 20, demoActive: 20,
  /** Archived accounts count here too, so archive-and-reopen cannot grow the database forever. */
  realTotal: 100, demoTotal: 100,
} as const;
/** Opening accounts and changing trading passwords run a heavy password hash: limit per user. */
export const ACCOUNT_WRITE_LIMIT = { name: 'acct-write', max: 20, windowMs: 15 * 60_000 } as const;

export function findType(id: string): AccountType | undefined {
  return ACCOUNT_TYPES.find((t) => t.id === id);
}

/** Leverage from the list, or a custom whole number from 1 to the type's maximum. */
export function leverageAllowed(t: AccountType, leverage: number): boolean {
  return Number.isInteger(leverage) && leverage >= 1 && leverage <= t.maxLeverage;
}

export function typeAllows(t: AccountType, kind: AccountKind): boolean {
  return !t.kinds || t.kinds.includes(kind);
}

/** Checks the config itself (run in tests so a bad edit is caught before it ships). */
export function validateTypes(types: readonly AccountType[] = ACCOUNT_TYPES): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const t of types) {
    if (ids.has(t.id)) problems.push(`${t.id}: duplicate id`);
    ids.add(t.id);
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(t.id)) problems.push(`${t.id}: bad id`);
    if (!/^\d+(\.\d+)?$/.test(t.spreadFromPips)) problems.push(`${t.id}: spread must be a decimal string`);
    if (!t.leverageOptions.length || t.leverageOptions.some((l) => !Number.isInteger(l) || l < 1 || l > t.maxLeverage)) problems.push(`${t.id}: leverage options out of range`);
    if (!t.platforms.length) problems.push(`${t.id}: no platform`);
    if (!t.currencies.length || t.currencies.some((c) => !/^[A-Z]{3}$/.test(c))) problems.push(`${t.id}: bad currency`);
    if (t.stopOutPercent >= t.marginCallPercent) problems.push(`${t.id}: stop out must be below margin call`);
    if (t.minDepositCents < 0 || t.commissionPerLotCents < 0) problems.push(`${t.id}: negative money`);
    if (!Number.isInteger(t.spreadPercent) || t.spreadPercent < 0 || t.spreadPercent > 500) problems.push(`${t.id}: spread percent out of range`);
    if (t.commissionPerLotCents > 0 && t.currencies.some((c) => c === 'JPY')) problems.push(`${t.id}: commission needs a currency with cents`);
  }
  return problems;
}
