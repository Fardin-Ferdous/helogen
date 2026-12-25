import type { Metadata } from 'next';
import { t } from '@helogen/ui';
import { currentLocale } from '@/lib/session';
import { ForgotForm } from '../forms';

export const metadata: Metadata = { title: 'Reset your password' };

export default async function ForgotPage() {
  const locale = await currentLocale();
  return (
    <>
      <h1>{t(locale, 'auth.forgot.title')}</h1>
      <p className="auth__lead">{t(locale, 'auth.forgot.lead')}</p>
      <ForgotForm />
    </>
  );
}
