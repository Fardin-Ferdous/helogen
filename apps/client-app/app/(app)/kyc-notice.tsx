// Tells the customer up front (on money pages) when verification limits apply, with a link to fix it.
import { t, Banner, type Locale } from '@helogen/ui';
import { kyc } from '@/lib/kyc';

export async function KycNotice({ userId, locale, purpose }: { userId: string; locale: Locale; purpose: 'deposit' | 'withdraw' }) {
  const k = await kyc();
  if (!k) return null;
  const a = await k.kyc.allowance(userId);
  const state = purpose === 'deposit' ? a.deposit : a.withdraw;
  if (state === 'ok') return null;
  const key = state === 'review' ? 'err.money.kycReview' : state === 'expired' ? 'err.money.kycExpired' : state === 'level' ? 'err.money.kycLevel' : 'err.money.kycVerify';
  return (
    <Banner tone={state === 'review' || state === 'expired' ? 'error' : 'info'} title={t(locale, key)}
      action={state === 'review' ? undefined : <a className="h-btn h-btn--secondary h-btn--md" href="/verification">{t(locale, 'kyc.title')}</a>} />
  );
}
