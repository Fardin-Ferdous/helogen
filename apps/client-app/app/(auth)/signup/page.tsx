import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { t } from '@helogen/ui';
import { currentLocale, currentUser } from '@/lib/session';
import { SignUpForm } from '../forms';
import { googleButton } from '@/lib/google';
import { homePath } from '@/lib/look';

export const metadata: Metadata = { title: 'Open an account' };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (await currentUser()) redirect(homePath());
  const locale = await currentLocale();
  // Invite links: /signup?ref=CODE fills the partner code (checked again on submit).
  const ref = (await searchParams).ref;
  const invite = typeof ref === 'string' && /^[A-Za-z0-9]{4,16}$/.test(ref) ? ref.toUpperCase() : undefined;
  return (
    <>
      <h1>{t(locale, 'auth.signup.title')}</h1>
      <p className="auth__lead">{t(locale, 'auth.signup.lead')}</p>
      <SignUpForm invite={invite} google={googleButton()} />
    </>
  );
}
