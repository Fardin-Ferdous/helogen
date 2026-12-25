/**
 * Staff sessions. Every page, route and server action calls requireStaff() itself (the proxy is not a
 * security boundary). Cookie names differ from the customer site's, and production uses its own domain.
 */
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isIP } from 'node:net';
import { can, STAFF_SESSION, portalOrigins, portalForHosts, onPortal, PORTAL_NAMES, type Permission, type Portal, type Staff } from '@helogen/staff';
import { env } from './env';
import { services } from './services';

const secure = env.ADMIN_ORIGIN.startsWith('https://');
export const STAFF_COOKIE = secure ? '__Host-hs_s' : 'hs_s';

export async function setStaffCookie(token: string) {
  (await cookies()).set(STAFF_COOKIE, token, { httpOnly: true, secure, path: '/', sameSite: 'strict', maxAge: Math.floor(STAFF_SESSION.maxMs / 1000) });
}
export async function clearStaffCookie() {
  (await cookies()).set(STAFF_COOKIE, '', { httpOnly: true, secure, path: '/', sameSite: 'strict', maxAge: 0 });
}
/** Separate staff portals (each role at its own address). Checked at boot. */
export const PORTAL_ORIGINS = portalOrigins(env.ADMIN_ORIGIN, env.ADMIN_PORTALS, env.NODE_ENV === 'production');
/** The portal this request came in on (null = the main address, every role). */
export async function currentPortal(): Promise<Portal | null | 'none'> { const h = await headers(); return portalForHosts([h.get('host'), h.get('x-forwarded-host')], PORTAL_ORIGINS); }
export async function portalName(): Promise<string | null> { const p = await currentPortal(); return p && p !== 'none' ? PORTAL_NAMES[p] : null; }

/**
 * After a successful sign-in: on a portal, only staff with that role keep the session (the new session is ended
 * at once otherwise). Returns an error message, or null when the cookie is set.
 */
export async function startStaffSession(token: string): Promise<string | null> {
  const s = await services();
  const portal = await currentPortal();
  if (s && portal) {
    const found = await s.staff.session(token);
    if (!found || !onPortal(found.staff, portal)) {
      if (found) await s.staff.logout(token, found.staff.id);
      return portal === 'none' ? 'This address is not a staff portal.' : `This account cannot use the ${PORTAL_NAMES[portal]}. Use your own portal.`;
    }
  }
  await setStaffCookie(token);
  return null;
}

export async function staffToken() { return (await cookies()).get(STAFF_COOKIE)?.value ?? ''; }

export async function requestInfo(): Promise<{ ip: string | null; ua: string | null }> {
  const h = await headers();
  let ip: string | null = null;
  if (env.TRUST_PROXY_HOPS > 0) {
    const chain = (h.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const c = chain[chain.length - env.TRUST_PROXY_HOPS];
    if (c && isIP(c)) ip = c;
  }
  return { ip, ua: h.get('user-agent')?.slice(0, 512) ?? null };
}

export async function currentStaff(): Promise<{ staff: Staff; token: string } | null> {
  const s = await services();
  const token = await staffToken();
  if (!s || !token) return null;
  const found = await s.staff.session(token);
  // On a portal the person acts with that role only (and not at all without it).
  const staff = found ? onPortal(found.staff, await currentPortal()) : null;
  return staff ? { staff, token } : null;
}

/** Signed-in staff with the permission, or off to sign-in / a "no access" page. */
export async function requireStaff(perm?: Permission): Promise<{ staff: Staff; token: string }> {
  const cur = await currentStaff();
  if (!cur) redirect('/login');
  if (perm && !can(cur.staff, perm)) redirect('/denied');
  return cur;
}

/** Route handlers (JSON): same origin only. */
export async function assertSameOrigin(request: Request) {
  const portal = await currentPortal();
  if (portal === 'none') throw new Response('Forbidden', { status: 403 });
  const expected = portal ? PORTAL_ORIGINS[portal]! : new URL(env.ADMIN_ORIGIN).origin;
  if (request.headers.get('origin') !== expected) throw new Response('Forbidden', { status: 403 });
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') throw new Response('Forbidden', { status: 403 });
}
