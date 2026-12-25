/**
 * Separate staff portals (owner's request 2026-12-12): each role opens the back office at its own address, e.g.
 * http://finance.localhost:3100. On a portal only staff with that role may sign in, and they act with that role only
 * (a person with two roles sees one role's pages per portal). The main address (ADMIN_ORIGIN) keeps every role.
 *
 * Addresses: ADMIN_PORTALS ("finance=https://finance.ops.example.com,support=...") sets them. Without it, development
 * puts each role on a sub-address of ADMIN_ORIGIN (finance.localhost); production has no portals until they are set.
 * Cookies are per host, so each portal has its own sign-in. The Host header only ever narrows access, never widens it.
 */
import { ROLES, type Role } from './config.ts';
import type { Staff } from './repo.ts';

export type Portal = Role;
export const PORTAL_NAMES: Record<Portal, string> = { admin: 'Admin portal', finance: 'Finance portal', compliance: 'Compliance portal', support: 'Support portal' };

/** Portal → origin. Throws on a bad ADMIN_PORTALS value (checked at boot). */
export function portalOrigins(adminOrigin: string, configured: string | undefined, production: boolean): Partial<Record<Portal, string>> {
  const out: Partial<Record<Portal, string>> = {};
  const main = new URL(adminOrigin);
  if (configured && configured.trim()) {
    for (const part of configured.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [role, url] = part.split('=') as [string, string | undefined];
      if (!(ROLES as readonly string[]).includes(role) || !url) throw new Error(`ADMIN_PORTALS: "${part}" must be role=https://host`);
      const u = new URL(url);
      if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) throw new Error(`ADMIN_PORTALS: ${role} must be an origin only`);
      if (production && u.protocol !== 'https:') throw new Error(`ADMIN_PORTALS: ${role} must be https in production`);
      if (u.host === main.host || Object.values(out).includes(u.origin)) throw new Error(`ADMIN_PORTALS: ${role} needs its own host`);
      out[role as Portal] = u.origin;
    }
    return out;
  }
  if (production) return out;
  for (const r of ROLES) out[r] = `${main.protocol}//${r}.${main.host}`;
  return out;
}

/** Which portal a request's host belongs to (null = the main address or an unknown host: no narrowing). */
export function portalForHost(host: string | null | undefined, origins: Partial<Record<Portal, string>>): Portal | null {
  const h = (host ?? '').trim().toLowerCase();
  if (!h) return null;
  for (const [role, origin] of Object.entries(origins) as [Portal, string][]) if (new URL(origin).host === h) return role;
  return null;
}

/**
 * The portal of a request from every host it names (Host, and X-Forwarded-Host, which Next.js keeps when it renders
 * the page after a server action redirect from its own address). Narrowing only: any portal named wins over the main
 * address, and two different portals mean no one may act ('none').
 */
export function portalForHosts(hosts: readonly (string | null | undefined)[], origins: Partial<Record<Portal, string>>): Portal | null | 'none' {
  const found = new Set(hosts.flatMap((h) => (h ?? '').split(',').map((x) => portalForHost(x, origins))).filter((p): p is Portal => p !== null));
  if (found.size > 1) return 'none';
  return found.size ? [...found][0]! : null;
}

/** The staff member as seen on this portal: only that role, or null when they do not have it. */
export function onPortal(staff: Staff, portal: Portal | null | 'none'): Staff | null {
  if (portal === 'none') return null;
  if (!portal) return staff;
  return staff.roles.includes(portal) ? { ...staff, roles: [portal] } : null;
}
