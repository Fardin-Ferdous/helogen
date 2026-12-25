/**
 * HTTP security headers for every Helogen response (roadmap gaps #19, #22).
 * Used by apps/client-app and apps/admin-app middleware. Pure function so it is unit-tested.
 */

export interface HeaderOptions {
  /** Per-request CSP nonce (base64, >= 128 bits). */
  nonce: string;
  /** Development relaxes only what Next.js dev tooling needs. */
  dev?: boolean;
  /** Extra origins allowed for fetch/XHR (e.g. the API domain, error monitoring). */
  connectSrc?: readonly string[];
  /** Origins allowed to frame payment iframes INTO our page (the PSP's hosted fields). */
  frameSrc?: readonly string[];
  /** Report endpoint for CSP violations. */
  reportUri?: string;
  /** Pages that open a sign-in popup (Google through Firebase): keep the popup's link back to this page. */
  popups?: boolean;
  /** Admin app: stricter (no framing, no third-party anything). */
  admin?: boolean;
}

const NONCE_RE = /^[A-Za-z0-9+/=_-]{22,}$/;

export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function cleanOrigins(list: readonly string[] | undefined): string[] {
  return (list ?? []).filter((o) => {
    try {
      const u = new URL(o);
      return u.protocol === 'https:' || u.protocol === 'wss:';
    } catch {
      return false;
    }
  });
}

export function buildCsp(opts: HeaderOptions): string {
  if (!NONCE_RE.test(opts.nonce)) throw new Error('CSP nonce must be at least 128 bits of base64');
  const connect = ["'self'", ...cleanOrigins(opts.connectSrc)];
  const frames = opts.admin ? ["'none'"] : cleanOrigins(opts.frameSrc).length ? cleanOrigins(opts.frameSrc) : ["'none'"];
  const script = [`'nonce-${opts.nonce}'`, "'strict-dynamic'"];
  if (opts.dev) script.push("'unsafe-eval'"); // Next.js dev overlay only
  if (opts.dev) connect.push('ws:');

  const d: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': script,
    'style-src': ["'self'", `'nonce-${opts.nonce}'`],
    // <style> elements need the nonce; style="" attributes are allowed because components
    // set sizes inline and attributes cannot run code (CSP Level 3 style-src-attr).
    'style-src-elem': ["'self'", `'nonce-${opts.nonce}'`],
    'style-src-attr': ["'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'"],
    'connect-src': connect,
    'frame-src': frames,
    'frame-ancestors': ["'none'"],
    'form-action': ["'self'"],
    'base-uri': ["'none'"],
    'object-src': ["'none'"],
    'worker-src': ["'self'", 'blob:'],
    'manifest-src': ["'self'"],
  };
  const parts = Object.entries(d).map(([k, v]) => `${k} ${v.join(' ')}`);
  if (!opts.dev) parts.push('upgrade-insecure-requests');
  if (opts.reportUri) parts.push(`report-uri ${opts.reportUri}`);
  return parts.join('; ');
}

export function securityHeaders(opts: HeaderOptions): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Security-Policy': buildCsp(opts),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=(self), usb=()',
    'Cross-Origin-Opener-Policy': opts.popups && !opts.admin ? 'same-origin-allow-popups' : 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-DNS-Prefetch-Control': 'off',
  };
  if (!opts.dev) h['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains; preload';
  if (opts.admin) {
    h['Cache-Control'] = 'no-store';
    h['X-Robots-Tag'] = 'noindex, nofollow';
  }
  return h;
}
