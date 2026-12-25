import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { t, Banner, type MessageKey } from '@helogen/ui';
import { googleButton } from '@/lib/google';
import { currentLocale, currentUser } from '@/lib/session';
import { LoginForm } from '../forms';
import { homePath } from '@/lib/look';

export const metadata: Metadata = { title: 'Sign in' };

const GOOGLE_NOTE: Record<string, MessageKey> = { link: 'auth.google.link', failed: 'auth.google.failed', cancelled: 'auth.google.cancelled', limited: 'auth.google.limited', down: 'auth.google.down' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; google?: string }> }) {
  if (await currentUser()) redirect(homePath());
  const locale = await currentLocale();
  const { next, google: note } = await searchParams;
  const noteKey = typeof note === 'string' ? GOOGLE_NOTE[note] : undefined;
  return (
    <>
      <h1>{t(locale, 'auth.login.title')}</h1>
      <p className="auth__lead">{t(locale, 'auth.login.lead')}</p>
      {noteKey ? <Banner tone={note === 'link' ? 'info' : 'error'} title={t(locale, noteKey)} /> : null}
      <LoginForm next={typeof next === 'string' ? next : undefined} google={googleButton()} />
    </>
  );
}
