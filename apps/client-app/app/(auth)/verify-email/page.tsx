import type { Metadata } from 'next';
import { t, Banner } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { VerifyEmailForm } from '../forms';

export const metadata: Metadata = { title: 'Confirm your email', referrer: 'no-referrer' };

// The link only opens this page; nothing is used up until the person presses the button,
// so email scanners that open links cannot spend the token.
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const locale = await currentLocale();
  const { token } = await searchParams;
  const valid = typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
  return (
    <>
      <h1>{t(locale, 'auth.verify.title')}</h1>
      <p className="auth__lead">{t(locale, 'auth.verify.lead')}</p>
      {valid ? <VerifyEmailForm token={token} /> : <Banner tone="error" title={t(locale, 'msg.linkInvalid')} />}
    </>
  );
}
