/**
 * Languages, direction and number/money formatting.
 * Money arrives as integer minor units (CLAUDE.md rule 1) and is formatted
 * without ever converting to a float, so cents can never drift.
 */
import { en, type MessageKey, type Messages } from './messages.en.ts';
import { bn } from './messages.bn.ts';

export type Locale = 'en' | 'bn';
export const LOCALES: Record<Locale, { label: string; dir: 'ltr' | 'rtl'; intl: string }> = {
  en: { label: 'English', dir: 'ltr', intl: 'en-US' },
  bn: { label: 'বাংলা', dir: 'ltr', intl: 'bn-BD' },
};
// Right-to-left languages (e.g. Arabic) are added here with dir: 'rtl'; components use logical CSS so nothing else changes.

const CATALOGS: Record<Locale, Messages> = { en, bn };

export function isLocale(x: unknown): x is Locale {
  return typeof x === 'string' && Object.hasOwn(LOCALES, x);
}

/**
 * Live content from the Admin CMS: only the texts staff changed (per language). The server refreshes it every
 * few seconds; the browser gets the same set through <UIProvider overrides>. Empty = the texts in this package.
 */
export type ContentOverrides = Partial<Record<Locale, Record<string, string>>>;
let OVERRIDES: ContentOverrides = {};
export function setContentOverrides(o: ContentOverrides | undefined) { if (o) OVERRIDES = o; }
export function contentOverride(locale: Locale, key: string): string | undefined {
  const v = OVERRIDES[locale]?.[key];
  return typeof v === 'string' ? v : undefined;
}

/** Brand placeholders any text may use; filled from the (editable) brand texts. */
export const BRAND_PLACEHOLDERS = { company: 'brand.company', site: 'brand.site', admin: 'brand.admin' } as const satisfies Record<string, MessageKey>;
function raw(locale: Locale, key: string): string {
  const cat = (CATALOGS[locale] ?? en) as Record<string, string>;
  return contentOverride(locale, key) ?? cat[key] ?? contentOverride('en', key) ?? (en as Record<string, string>)[key] ?? key;
}
/** Fills {company}, {site}, {admin} (and any vars) in a text that did not come through t(), e.g. help articles. */
export function fillText(locale: Locale, template: string, vars?: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, name: string) => {
    if (vars && Object.hasOwn(vars, name)) return String(vars[name]);
    if (Object.hasOwn(BRAND_PLACEHOLDERS, name)) return raw(locale, BRAND_PLACEHOLDERS[name as keyof typeof BRAND_PLACEHOLDERS]);
    return m;
  });
}

/** Translate. Unknown locale falls back to English; placeholders are filled as plain text. */
export function t(locale: Locale, key: MessageKey, vars?: Record<string, string | number>): string {
  const template = raw(locale, key);
  return template.includes('{') ? fillText(locale, template, vars) : template;
}

export function dirFor(locale: Locale): 'ltr' | 'rtl' {
  return LOCALES[locale]?.dir ?? 'ltr';
}

/** Digits for figures. Traders read prices in Latin digits by default; text may use native digits. */
export type Digits = 'latn' | 'native';

function intlLocale(locale: Locale, digits: Digits): string {
  const base = LOCALES[locale]?.intl ?? 'en-US';
  return digits === 'latn' ? `${base}-u-nu-latn` : base;
}

const FRACTION_CACHE = new Map<string, number>();
export function currencyDigits(currency: string): number {
  const c = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) throw new Error(`Invalid currency code: ${currency}`);
  let d = FRACTION_CACHE.get(c);
  if (d === undefined) {
    d = new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).resolvedOptions().maximumFractionDigits ?? 2;
    FRACTION_CACHE.set(c, d);
  }
  return d;
}

/** Turns integer minor units into an exact decimal string, e.g. 123456n (USD) -> "1234.56". */
export function minorToDecimalString(minor: bigint | number, currency: string): string {
  if (typeof minor === 'number' && !Number.isSafeInteger(minor)) throw new Error('Minor units must be a safe integer');
  const v = BigInt(minor);
  const digits = currencyDigits(currency);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  if (digits === 0) return `${neg ? '-' : ''}${abs}`;
  const s = abs.toString().padStart(digits + 1, '0');
  return `${neg ? '-' : ''}${s.slice(0, -digits)}.${s.slice(-digits)}`;
}

export interface MoneyFormat {
  locale?: Locale;
  digits?: Digits;
  /** 'auto': minus only. 'always': + for gains, − for losses (P/L). */
  sign?: 'auto' | 'always';
  /** Show the currency symbol. */
  symbol?: boolean;
}

export function formatMoney(minor: bigint | number, currency: string, opts: MoneyFormat = {}): string {
  const { locale = 'en', digits = 'latn', sign = 'auto', symbol = true } = opts;
  const decimal = minorToDecimalString(minor, currency);
  const fd = currencyDigits(currency);
  const nf = new Intl.NumberFormat(intlLocale(locale, digits), {
    style: symbol ? 'currency' : 'decimal',
    currency: currency.toUpperCase(),
    minimumFractionDigits: fd,
    maximumFractionDigits: fd,
    signDisplay: sign === 'always' ? 'exceptZero' : 'auto',
  });
  // String input keeps full precision (ECMA-402 NumberFormat v3).
  return nf.format(decimal as unknown as number).replace('-', '−');
}

export function formatNumber(value: number, opts: { locale?: Locale; digits?: Digits; fraction?: number } = {}): string {
  const { locale = 'en', digits = 'latn', fraction } = opts;
  return new Intl.NumberFormat(intlLocale(locale, digits), {
    minimumFractionDigits: fraction,
    maximumFractionDigits: fraction ?? 20,
  }).format(value).replace('-', '−');
}

export function formatDateTime(date: Date | number, opts: { locale?: Locale; timeZone?: string } = {}): string {
  const { locale = 'en', timeZone = 'Asia/Dhaka' } = opts;
  return new Intl.DateTimeFormat(intlLocale(locale, 'native'), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(date);
}

/** Date only (e.g. "7 Dec 2026"). Day-based charts pass timeZone 'UTC' because their days are UTC days. */
export function formatDate(date: Date | number, opts: { locale?: Locale; timeZone?: string } = {}): string {
  const { locale = 'en', timeZone = 'Asia/Dhaka' } = opts;
  return new Intl.DateTimeFormat(intlLocale(locale, 'native'), { dateStyle: 'medium', timeZone }).format(date);
}

/** Time only (e.g. "14:30"), 24-hour. */
export function formatTime(date: Date | number, opts: { locale?: Locale; timeZone?: string } = {}): string {
  const { locale = 'en', timeZone = 'Asia/Dhaka' } = opts;
  return new Intl.DateTimeFormat(intlLocale(locale, 'native'), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(date);
}

export { en, bn };
export type { MessageKey, Messages };
