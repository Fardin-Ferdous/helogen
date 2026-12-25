// Staff portals: which link clicks may open the next page inside the running app (no full page reload; owner,
// 2026-12-13). Only a plain left click on a link to another page of this same portal. Anything else (new tab, other
// site, file download, API address, sign-in pages, same-page anchors) keeps the browser's normal behaviour.
// This is speed only: every page, route and action still checks the session itself.

export interface ClickInfo {
  button: number; meta: boolean; ctrl: boolean; shift: boolean; alt: boolean; defaultPrevented: boolean;
  href: string | null; target: string | null; download: boolean; reload: boolean;
}

/** The path to open inside the app, or null to let the browser handle the click. */
export function softNavTarget(c: ClickInfo, origin: string, current: string): string | null {
  if (c.defaultPrevented || c.button !== 0 || c.meta || c.ctrl || c.shift || c.alt) return null;
  if (!c.href || c.download || c.reload || (c.target && c.target !== '_self')) return null;
  let u: URL;
  const here = new URL(current, origin);
  try { u = new URL(c.href, here); } catch { return null; }
  if (u.origin !== origin || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null;
  if (/^\/(api|login|logout|_next)(\/|$)/.test(u.pathname)) return null;
  if (u.pathname === here.pathname && u.search === here.search && u.hash) return null; // same-page anchor
  return u.pathname + u.search + u.hash;
}
