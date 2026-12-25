import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { t, Banner } from '@helogen/ui';
import { currentLocale, currentUser, readCookie } from '@/lib/session';
import { identity } from '@/lib/identity';
import { GoogleSignUpForm } from '../../forms';
import { homePath } from '@/lib/look';

export const metadata: Metadata = { title: 'Finish opening your account' };

export default async function GoogleSignUpPage() {
  if (await currentUser()) redirect(homePath());
  const locale = await currentLocale();
  const email = await (await identity()).googleSignupEmail(await readCookie('googleSignup'));
  return (
    <>
      <h1>{t(locale, 'auth.google.finishTitle')}</h1>
      {!email ? (
        <div className="stack"><Banner tone="info" title={t(locale, 'auth.google.gone')} /><a className="link" href="/signup">{t(locale, 'auth.back')}</a></div>
      ) : (
        <>
          <p className="auth__lead">{t(locale, 'auth.google.finishLead', { email })}</p>
          <GoogleSignUpForm email={email} />
        </>
      )}
    </>
  );
}
