/**
 * Cookies, request details and the session checks every page and action uses.
 * Rule: a page or server action that needs a user calls requireUser() itself —
 * the proxy and layouts are not a security boundary (CLAUDE.md, Next.js section).
 */
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isIP } from 'node:net';
import { randomToken, type RequestContext, type User, type Session } from '@helogen/identity';
import { isLocale, type Locale } from '@helogen/ui';
import { parseTerminal, type Terminal } from '@helogen/accounts';
import { env } from './env';
import { identity } from './identity';
import { liveContent } from './content';

const secure = env.WEB_ORIGIN.startsWith('https://');
// __Host- cookies must be Secure, host-only and Path=/ — the browser refuses them otherwise.
const name = (base: string) => (secure ? `__Host-${base}` : base);
export const COOKIES = { session: name('hx_s'), mfa: name('hx_mfa'), passkey: name('hx_pk'), device: name('hx_d'), google: name('hx_g'), googleSignup: name('hx_gs'), campaign: name('hx_cmp') } as const;
const base = { httpOnly: true, secure, path: '/' } as const;

export async function setSessionCookie(token: string, maxAgeSeconds: number) {
  (await cookies()).set(COOKIES.session, token, { ...base, sameSite: 'lax', maxAge: maxAgeSeconds });
}
export async function setShortCookie(which: 'mfa' | 'passkey', value: string, maxAgeSeconds: number) {
  (await cookies()).set(COOKIES[which], value, { ...base, sameSite: 'strict', maxAge: maxAgeSeconds });
}
/** Google sign-in: must survive the trip back from Google (a cross-site navigation), so SameSite=Lax. */
export async function setGoogleCookie(which: 'google' | 'googleSignup', value: string, maxAgeSeconds: number) {
  (await cookies()).set(COOKIES[which], value, { ...base, sameSite: 'lax', maxAge: maxAgeSeconds });
}
/** Step 21: the partner campaign a visitor came from (30 days; Lax so it survives the click from another site). */
export async function setCampaignCookie(code: string) {
  (await cookies()).set(COOKIES.campaign, code, { ...base, sameSite: 'lax', maxAge: 30 * 24 * 3600 });
}
export async function readCookie(which: keyof typeof COOKIES) {
  return (await cookies()).get(COOKIES[which])?.value ?? null;
}
export async function clearCookie(which: keyof typeof COOKIES) {
  (await cookies()).set(COOKIES[which], '', { ...base, sameSite: 'strict', maxAge: 0 });
}

/** Client IP: only from X-Forwarded-For when we know how many trusted proxies added to it. */
export async function requestContext(): Promise<RequestContext> {
  const h = await headers();
  let ip: string | null = null;
  if (env.TRUST_PROXY_HOPS > 0) {
    const chain = (h.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const candidate = chain[chain.length - env.TRUST_PROXY_HOPS];
    if (candidate && isIP(candidate)) ip = candidate;
  }
  const jar = await cookies();
  let deviceId = jar.get(COOKIES.device)?.value ?? null;
  if (!deviceId || !/^[A-Za-z0-9_-]{43}$/.test(deviceId)) {
    deviceId = randomToken(32);
    try { jar.set(COOKIES.device, deviceId, { ...base, sameSite: 'lax', maxAge: 400 * 24 * 3600 }); } catch { /* read-only during page render */ }
  }
  return { ip, userAgent: h.get('user-agent')?.slice(0, 512) ?? null, deviceId };
}

export async function currentUser(): Promise<{ user: User; session: Session } | null> {
  const token = await readCookie('session');
  return token ? (await identity()).getSession(token) : null;
}

/** Use at the top of every protected page and server action. */
export async function requireUser(): Promise<{ user: User; session: Session }> {
  const s = await currentUser();
  if (!s) redirect('/login');
  return s;
}

/** Language and trading-terminal choices (no theme: dark only). Only known values are stored. */
export type PrefKind = 'locale' | 'terminal';
const PREF_COOKIE: Record<PrefKind, string> = { locale: 'hx_locale', terminal: 'hx_terminal' };
export async function setPreference(kind: PrefKind, value: unknown) {
  const ok = kind === 'locale' ? isLocale(value)
    : kind === 'terminal' ? parseTerminal(value) === value
    : false;
  if (!ok) return;
  (await cookies()).set(PREF_COOKIE[kind], String(value), { ...base, sameSite: 'lax', maxAge: 400 * 24 * 3600 });
}

/** Where the Trade button goes: ask every time (default), the web terminal or the desktop app. */
export async function currentTerminal(): Promise<Terminal> {
  return parseTerminal((await cookies()).get(PREF_COOKIE.terminal)?.value);
}

export async function currentLocale(): Promise<Locale> {
  await liveContent(); // texts changed in the Admin CMS (cached a few seconds)
  const v = (await cookies()).get('hx_locale')?.value;
  return isLocale(v) ? v : 'en';
}

/** Route handlers (JSON endpoints) must call this: blocks cross-site requests. */
export async function assertSameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (origin !== new URL(env.WEB_ORIGIN).origin) throw new Response('Forbidden', { status: 403 });
  if (request.headers.get('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin') throw new Response('Forbidden', { status: 403 });
}
