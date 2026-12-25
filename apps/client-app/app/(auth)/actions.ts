'use server';
/**
 * Sign-in server actions. Next.js checks that each action call comes from our own origin;
 * every action also validates its input inside the identity service (zod) before using it.
 */
import { redirect } from 'next/navigation';
import { identity } from '@/lib/identity';
import { requestContext, setSessionCookie, setShortCookie, readCookie, clearCookie, currentLocale } from '@/lib/session';
import { say } from '@/lib/words';
import { supportServices } from '@/lib/support';
import { homePath } from '@/lib/look';

export interface AuthState {
  ok?: boolean;
  message?: string;
  errors?: Partial<Record<string, string>>;
  values?: Record<string, string>;
}

const str = (fd: FormData, k: string, max = 300) => String(fd.get(k) ?? '').slice(0, max);

/** Step 21: a new customer who came from a partner's tracking link counts for that campaign (the database checks the
 * partner code and that the account is new). Never blocks or changes the sign-up. */
async function countCampaignSignup(who: { email?: string; id?: string }) {
  const code = await readCookie('campaign');
  if (!code) return;
  try {
    const s = await supportServices();
    if (s && (await s.marketing.signup(who, code))) await clearCookie('campaign');
  } catch { /* stats only */ }
}

/** Only same-site paths like "/security"; never "//evil.com" or "/\\evil.com". */
function safeNext(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : '';
  return /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%]{0,200}$/.test(s) ? s : homePath();
}

async function translateErrors(errors: Partial<Record<string, string>> | undefined) {
  if (!errors) return undefined;
  const locale = await currentLocale();
  return Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, say(locale, v)]));
}

export async function loginAction(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const svc = await identity();
  const r = await svc.login({ email: str(fd, 'email'), password: str(fd, 'password') }, await requestContext());
  if (r.status === 'ok') {
    await clearCookie('mfa');
    await setSessionCookie(r.session.token, r.session.maxAgeSeconds);
    redirect(safeNext(fd.get('next')));
  }
  if (r.status === 'mfa_required') {
    await setShortCookie('mfa', r.challengeToken, r.maxAgeSeconds);
    redirect('/login/verify');
  }
  return { message: say(await currentLocale(), r.message), values: { email: str(fd, 'email', 254) } };
}

export async function mfaAction(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const challenge = await readCookie('mfa');
  const locale = await currentLocale();
  if (!challenge) redirect('/login');
  const method = fd.get('method') === 'recovery' ? 'recovery' : 'totp';
  const r = await (await identity()).completeMfa(challenge, method, str(fd, 'code', 20), await requestContext());
  if (r.status === 'ok') {
    await clearCookie('mfa');
    await setSessionCookie(r.session.token, r.session.maxAgeSeconds);
    redirect(homePath());
  }
  if (r.status === 'mfa_required') return {};
  return { message: say(locale, r.message) };
}

export async function signUpAction(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const r = await (await identity()).signUp(
    {
      email: str(fd, 'email'),
      password: str(fd, 'password'),
      country: str(fd, 'country', 2),
      locale: await currentLocale(),
      partnerCode: str(fd, 'partnerCode', 32),
      termsAccepted: fd.get('terms') === 'on',
    },
    await requestContext(),
  );
  if (r.ok) {
    await countCampaignSignup({ email: str(fd, 'email', 254) });
    return { ok: true, message: say(await currentLocale(), r.message) };
  }
  return { errors: await translateErrors(r.errors), values: { email: str(fd, 'email', 254), country: str(fd, 'country', 2), partnerCode: str(fd, 'partnerCode', 32) } };
}

export async function verifyEmailAction(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const r = await (await identity()).verifyEmail(str(fd, 'token', 64));
  return { ok: r.ok, message: say(await currentLocale(), r.message) };
}

export async function forgotAction(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const r = await (await identity()).requestPasswordReset(str(fd, 'email'), await requestContext());
  return { ok: true, message: say(await currentLocale(), r.message) };
}

export async function resetAction(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const r = await (await identity()).resetPassword(str(fd, 'token', 64), str(fd, 'password'));
  if (r.ok) return { ok: true, message: say(await currentLocale(), r.message) };
  return { errors: await translateErrors(r.errors) };
}

export async function logoutAction(): Promise<void> {
  await (await identity()).logout(await readCookie('session'));
  await clearCookie('session');
  redirect('/login');
}

/** New Google customer: the ticket lives in a 15-minute cookie set when Google sent them back. */
export async function googleSignUpAction(_prev: AuthState, fd: FormData): Promise<AuthState> {
  const ticket = await readCookie('googleSignup');
  const locale = await currentLocale();
  const r = await (await identity()).finishGoogleSignUp(ticket, {
    country: str(fd, 'country', 2), locale, partnerCode: str(fd, 'partnerCode', 32), termsAccepted: fd.get('terms') === 'on',
  }, await requestContext());
  if (r.ok) {
    await clearCookie('googleSignup');
    await countCampaignSignup({ id: r.user.id });
    await setSessionCookie(r.session.token, r.session.maxAgeSeconds);
    redirect(homePath());
  }
  return { errors: await translateErrors(r.errors), values: { country: str(fd, 'country', 2), partnerCode: str(fd, 'partnerCode', 32) } };
}
