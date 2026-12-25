// Small display helpers for the Verification pages (not a page file, so it may export anything).
import type { Locale } from '@helogen/ui';
import { KYC_CONFIG } from '@helogen/kyc';

/** micro-USD → "$2,000" (whole dollars; limits are round numbers). */
export function usd(micro: bigint): string {
  return `$${(micro / 1_000_000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

export function dateText(locale: Locale, d: Date): string {
  return new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(d);
}

export function countryOptions(locale: Locale): { value: string; label: string }[] {
  const names = new Intl.DisplayNames([locale === 'bn' ? 'bn' : 'en'], { type: 'region' });
  return [...KYC_CONFIG.COUNTRIES].map((c) => ({ value: c, label: names.of(c) ?? c })).sort((a, b) => a.label.localeCompare(b.label, locale));
}
