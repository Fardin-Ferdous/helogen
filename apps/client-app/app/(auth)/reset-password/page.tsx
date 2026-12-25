import type { Metadata } from 'next';
import { t, Banner } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { ResetForm } from '../forms';

export const metadata: Metadata = { title: 'Choose a new password', referrer: 'no-referrer' };

// The link only opens this page; nothing is used up until the person presses the button,
// so email scanners that open links cannot spend the token.
export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const locale = await currentLocale();
  const { token } = await searchParams;
  const valid = typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
  return (
    <>
      <h1>{t(locale, 'auth.reset.title')}</h1>
      <p className="auth__lead">{t(locale, 'auth.reset.lead')}</p>
      {valid ? <ResetForm token={token} /> : <Banner tone="error" title={t(locale, 'msg.linkInvalid')} />}
    </>
  );
}
