// What happens after Google said who the customer is (direct Google, demo, or Firebase): the identity service's
// account rules for sign-in, connecting Google, or confirming it is you. Returns the page to go to next.
import { GOOGLE_MESSAGES, type GoogleAttempt, type GoogleProfile } from '@helogen/identity';
import { identity } from './identity';
import { currentUser, requestContext, setSessionCookie, setShortCookie, setGoogleCookie, clearCookie } from './session';

export const googleBack = (attempt: GoogleAttempt | null) =>
  attempt?.intent === 'login' || !attempt ? '/login' : attempt.next.startsWith('/security') ? '/security' : attempt.next;
export const withParam = (path: string, kv: string) => `${path}${path.includes('?') ? '&' : '?'}${kv}`;

export async function completeGoogle(attempt: GoogleAttempt, profile: GoogleProfile): Promise<string> {
  const svc = await identity();
  if (attempt.intent === 'login') {
    const out = await svc.googleLogin(profile, await requestContext());
    if (out.status === 'ok') {
      await clearCookie('mfa');
      await setSessionCookie(out.session.token, out.session.maxAgeSeconds);
      return attempt.next;
    }
    if (out.status === 'mfa_required') { await setShortCookie('mfa', out.challengeToken, out.maxAgeSeconds); return '/login/verify'; }
    if (out.status === 'google_signup') { await setGoogleCookie('googleSignup', out.ticket, out.maxAgeSeconds); return '/signup/google'; }
    if (out.status === 'google_link_needed') return '/login?google=link';
    return `/login?google=${out.status === 'rate_limited' ? 'limited' : 'failed'}`;
  }
  const sess = await currentUser();
  if (!sess) return '/login';
  if (attempt.intent === 'link') {
    const res = await svc.linkGoogle(sess, profile);
    return `/security?google=${res.ok ? 'linked' : res.message === GOOGLE_MESSAGES.taken ? 'taken' : 'notlinked'}`;
  }
  const res = await svc.reauthWithGoogle(sess, profile);
  return res.ok ? attempt.next : withParam(googleBack(attempt), 'google=notyours');
}
