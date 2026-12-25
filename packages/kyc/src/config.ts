/**
 * Verification and AML settings. Numbers here are business/compliance decisions: change them here only,
 * and keep the tests in step. Money is in minor units (cents); "micro-USD" = 1/1,000,000 of a dollar.
 */

/** What each verification level may do. */
export const LEVELS = {
  /** Email not confirmed or profile/phone missing: look around, no deposits. */
  none: { deposit: false, withdraw: false },
  /** Email + phone (OTP) + profile done: may open accounts (demo and real), but no money and no trading yet. */
  basic: { deposit: false, withdraw: false },
  /** NID approved by a person in the Admin CMS (name exactly as on the card): deposits, trading, withdrawals. */
  full: { deposit: true, withdraw: true },
} as const;
export type Level = keyof typeof LEVELS;

/** Total a "basic" customer may deposit before full verification (all currencies together). */
export const BASIC_DEPOSIT_CAP_MICRO_USD = 2_000n * 1_000_000n; // USD 2,000
/** Days after the first deposit to become fully verified; after that deposits, transfers and trading pause. */
export const VERIFY_WITHIN_DAYS = 30;

/**
 * Fixed rates used ONLY to count limits across currencies (micro-USD per minor unit).
 * Deliberately rounded up, so a limit is never under-counted. Review them monthly.
 */
export const LIMIT_RATES_MICRO_USD: Readonly<Record<string, bigint>> = {
  USD: 10_000n, // 1 cent
  EUR: 12_000n,
  GBP: 14_000n,
  AED: 2_800n,
  INR: 130n,
  JPY: 7_000n, // 1 yen (no minor unit)
};

/** AML rule thresholds (USD equivalents via LIMIT_RATES_MICRO_USD). */
export const AML = {
  largeDepositMicroUsd: 10_000n * 1_000_000n,
  structuringWindowHours: 24,
  structuringCount: 3,
  structuringTotalMicroUsd: 9_000n * 1_000_000n,
  rapidWindowHours: 24,
  rapidShare: 0.8, // withdrawing ≥ 80% of what came in during the window
  rapidMinMicroUsd: 1_000n * 1_000_000n,
  /** Countries that need enhanced checks (illustrative; compliance owns this list). */
  highRiskCountries: ['KP', 'IR', 'MM'] as readonly string[],
} as const;

/** Which rules stop money movement until staff close the case. */
export const BLOCKING_RULES: readonly string[] = ['sanctions_hit', 'document_reuse'];

// Identity is the national ID card (NID), front and back, checked by a person in the Admin CMS.
// Proof of residence is optional (kept for customers who want to add it); it is not needed for full verification.
export const DOC_TYPES = {
  identity: { nid: ['front', 'back'] },
  residence: { utility_bill: ['page'], bank_statement: ['page'], tax_letter: ['page'] },
} as const;
export type DocKind = keyof typeof DOC_TYPES;
export type DocType = { [K in DocKind]: keyof (typeof DOC_TYPES)[K] }[DocKind];
export type Side = 'front' | 'back' | 'page';

export const UPLOAD = {
  maxBytes: 10 * 1024 * 1024,
  maxPerDay: 20, // per customer
  maxLoose: 6, // uploaded but not yet sent for checking
  linkSeconds: 300, // signed view links live 5 minutes
  maxImageSide: 12_000,
} as const;

/** Bangladesh NID numbers: 10 digits (smart card), 13 or 17 digits (older cards). */
export const NID_NUMBER = /^(\d{10}|\d{13}|\d{17})$/;

export const PHONE = {
  codeMinutes: 10,
  maxTries: 5,
  sendsPerHour: 3,
} as const;

export const COUNTRIES = ['BD', 'IN', 'PK', 'NP', 'LK', 'MY', 'ID', 'TH', 'VN', 'PH', 'SG', 'AE', 'SA', 'EG', 'NG', 'KE', 'ZA', 'TR', 'GB', 'DE', 'BR', 'MX', 'AU',
  'US', 'CA', 'FR', 'IT', 'ES', 'NL', 'CN', 'JP', 'KR', 'RU', 'UA', 'KP', 'IR', 'MM'] as const;

export const ECONOMIC = {
  employment: ['employed', 'self_employed', 'unemployed', 'retired', 'student'],
  income: ['under_10k', '10k_50k', '50k_100k', '100k_250k', 'over_250k'],
  netWorth: ['under_10k', '10k_50k', '50k_100k', '100k_500k', 'over_500k'],
  sourceOfFunds: ['salary', 'business', 'savings', 'investments', 'inheritance', 'other'],
  experience: ['none', 'under_1y', '1_3y', 'over_3y'],
  purpose: ['speculation', 'hedging', 'investment'],
} as const;
