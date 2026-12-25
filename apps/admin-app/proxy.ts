/**
 * Next.js 16 proxy (formerly middleware): adds a per-request CSP nonce and all
 * security headers. This is NOT an auth layer — every route handler and server
 * action checks the session itself (CLAUDE.md, Next.js section).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { generateNonce, securityHeaders } from '@helogen/security';

const IS_ADMIN = true;
const DOCUMENT_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";

/** IPv4 address in a CIDR (or equal to a single address). IPv6 entries must match exactly. */
function inRange(ip: string, rule: string): boolean {
  const [base, bitsRaw] = rule.split('/');
  if (!bitsRaw) return ip === base;
  const toInt = (a: string) => a.split('.').reduce((n, x) => (n << 8) + Number(x), 0) >>> 0;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !/^\d+\.\d+\.\d+\.\d+$/.test(base ?? '')) return false;
  const bits = Number(bitsRaw);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (toInt(ip) & mask) === (toInt(base!) & mask);
}

/**
 * Zero-trust network rule: when ADMIN_ALLOWED_IPS is set (required in production), only those networks
 * (office, VPN, zero-trust gateway) reach any page. Everyone else gets a bare 404.
 */
function allowed(request: NextRequest): boolean {
  const list = (process.env.ADMIN_ALLOWED_IPS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!list.length) return process.env.NODE_ENV !== 'production';
  const hops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  const chain = (request.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const ip = hops > 0 ? chain[chain.length - hops] : undefined;
  return !!ip && list.some((r) => inRange(ip, r));
}

export function proxy(request: NextRequest) {
  if (!allowed(request)) return new NextResponse('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const nonce = generateNonce();
  const dev = process.env.NODE_ENV !== 'production';
  const headers = securityHeaders({
    nonce,
    dev,
    admin: IS_ADMIN,
    connectSrc: process.env.CSP_CONNECT_SRC?.split(',').map((s) => s.trim()).filter(Boolean),
    frameSrc: process.env.CSP_FRAME_SRC?.split(',').map((s) => s.trim()).filter(Boolean),
    reportUri: process.env.CSP_REPORT_URI || undefined,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', headers['Content-Security-Policy']!);

  // Customer documents get the strictest policy (proxy headers replace a route's own).
  if (request.nextUrl.pathname.startsWith('/api/documents/') || request.nextUrl.pathname.startsWith('/api/materials/') || request.nextUrl.pathname.startsWith('/api/readiness-docs/')) headers['Content-Security-Policy'] = DOCUMENT_CSP;
  // The Design Studio preview is the one page that may be framed, and only by this same staff panel.
  if (request.nextUrl.pathname === '/design-preview') {
    headers['Content-Security-Policy'] = headers['Content-Security-Policy']!.replace("frame-ancestors 'none'", "frame-ancestors 'self'");
    headers['X-Frame-Options'] = 'SAMEORIGIN';
  }
  // ...and the panel may show frames from itself only (the Design Studio preview). Set on every page, not just /design:
  // menu links change pages without a reload, and the browser keeps the first page's policy for the whole visit.
  // Every other page still refuses to be framed (frame-ancestors 'none'), so nothing else can appear in a frame.
  if (!request.nextUrl.pathname.startsWith('/api/documents/') && !request.nextUrl.pathname.startsWith('/api/materials/')) headers['Content-Security-Policy'] = headers['Content-Security-Policy']!.replace("frame-src 'none'", "frame-src 'self'");
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico|robots.txt).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
