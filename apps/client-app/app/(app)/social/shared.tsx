// Small pieces shared by the social-trading pages (not a page itself: page files may only export the page).
import { t, StatusPill, type Locale } from '@helogen/ui';

/** Basis points → "+12.34%" / "−5.00%". */
export const pct = (bp: number) => `${bp > 0 ? '+' : bp < 0 ? '−' : ''}${(Math.abs(bp) / 100).toFixed(2)}%`;

export function RiskPill({ score, locale }: { score: number; locale: Locale }) {
  return <StatusPill tone={score <= 3 ? 'success' : score <= 6 ? 'pending' : 'error'}>{t(locale, 'soc.risk', { n: score })}</StatusPill>;
}
