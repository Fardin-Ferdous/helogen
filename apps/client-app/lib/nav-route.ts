// The rule for which links move between pages without a full reload. Pure (no browser objects), so it is tested
// directly. Anything that is not a plain link to one of our own pages is left to the browser.

export type LinkInfo = { href: string | null; target?: string | null; download?: boolean; reload?: boolean };
export type Here = { href: string; origin: string; pathname: string; search: string };

/** The path to hand to the router, or null when the browser should handle the link itself. */
export function routeFor(link: LinkInfo, here: Here): string | null {
  if (link.target && link.target !== '_self') return null;
  if (link.download || link.reload) return null;
  const raw = (link.href ?? '').trim();
  if (!raw || raw.startsWith('#') || /^(mailto|tel|javascript|data|blob|file|vbscript):/i.test(raw)) return null;
  let url: URL;
  try { url = new URL(raw, here.href); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.origin !== here.origin) return null;
  if (url.username || url.password) return null;
  if (url.pathname === '/api' || url.pathname.startsWith('/api/') || /\.[a-z0-9]{1,8}$/i.test(url.pathname)) return null;
  // Same page with only a different #hash: let the browser jump.
  if (url.pathname === here.pathname && url.search === here.search && url.hash) return null;
  return url.pathname + url.search + url.hash;
}
