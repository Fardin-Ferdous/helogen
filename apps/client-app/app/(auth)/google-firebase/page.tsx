// Firebase mode only: connecting Google to an account, or confirming it is you with Google, lands here from
// /api/auth/google/start (which made the sealed 10-minute attempt cookie). The button opens the Google popup.
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { t } from '@helogen/ui';
import { currentLocale, currentUser, readCookie } from '@/lib/session';
import { firebaseGoogle } from '@/lib/google';
import { GoogleIcon } from '../forms';
import { FirebaseGoogleButton } from '../firebase-button';
import { deps } from '@/lib/deps';
import type { GoogleAttempt } from '@helogen/identity';

export const metadata: Metadata = { title: 'Continue with Google', robots: { index: false } };

export default async function GoogleFirebasePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const fb = firebaseGoogle();
  if (!fb) notFound();
  const state = (await searchParams).state;
  if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state)) notFound();
  // Peek at the sealed attempt (it is used up later by the sign-in route) to know what this is for.
  const raw = await readCookie('google');
  let intent: GoogleAttempt['intent'] = 'login';
  try { if (raw && raw.length <= 2000) intent = (JSON.parse((await deps()).cipher.decrypt(raw, 'google-attempt')) as GoogleAttempt).intent; } catch { /* treated as login */ }
  if (intent !== 'login' && !(await currentUser())) redirect('/login');
  const locale = await currentLocale();
  return (
    <>
      <h1>{t(locale, 'auth.google.fbTitle')}</h1>
      <p className="auth__lead">{t(locale, 'auth.google.fbLead')}</p>
      <FirebaseGoogleButton config={fb.config} intent={intent} state={intent === 'login' ? undefined : state}>
        <GoogleIcon /><span>{t(locale, 'auth.google')}</span>
      </FirebaseGoogleButton>
      <p className="small"><a className="link" href={intent === 'login' ? '/login' : '/security'}>{t(locale, 'auth.back')}</a></p>
    </>
  );
}
