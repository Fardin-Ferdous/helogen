import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { t } from '@helogen/ui';
import { currentLocale, readCookie } from '@/lib/session';
import { MfaForm } from '../../forms';

export const metadata: Metadata = { title: 'Two-step check' };

export default async function VerifyPage() {
  if (!(await readCookie('mfa'))) redirect('/login');
  const locale = await currentLocale();
  return (
    <>
      <h1>{t(locale, 'auth.mfa.title')}</h1>
      <p className="auth__lead">{t(locale, 'auth.mfa.lead')}</p>
      <MfaForm />
    </>
  );
}
