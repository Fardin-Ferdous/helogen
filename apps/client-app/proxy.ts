/**
 * Next.js 16 proxy (formerly middleware): adds a per-request CSP nonce and all
 * security headers. This is NOT an auth layer — every route handler and server
 * action checks the session itself (CLAUDE.md, Next.js section).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { generateNonce, securityHeaders } from '@helogen/security';

const IS_ADMIN = false;
const DOCUMENT_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";

// Google sign-in through Firebase: only these pages may talk to Firebase and open its popup.
const GOOGLE_PAGES = ['/login', '/signup', '/google-firebase'];
const FIREBASE_HOST = /^[a-z0-9.-]{4,100}$/.test(process.env.FIREBASE_AUTH_DOMAIN ?? '') ? process.env.FIREBASE_AUTH_DOMAIN! : null;

export function proxy(request: NextRequest) {
  const nonce = generateNonce();
  const dev = process.env.NODE_ENV !== 'production';
  const path = request.nextUrl.pathname;
  const google = Boolean(FIREBASE_HOST) && GOOGLE_PAGES.some((p) => path === p || path.startsWith(`${p}/`));
  const list = (v: string | undefined) => v?.split(',').map((s) => s.trim()).filter(Boolean) ?? [];
  const headers = securityHeaders({
    nonce,
    dev,
    admin: IS_ADMIN,
    popups: google,
    connectSrc: [...list(process.env.CSP_CONNECT_SRC), ...(google ? ['https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com', 'https://apis.google.com', 'https://www.googleapis.com'] : [])],
    frameSrc: [...list(process.env.CSP_FRAME_SRC), ...(google ? [`https://${FIREBASE_HOST}`] : [])],
    reportUri: process.env.CSP_REPORT_URI || undefined,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', headers['Content-Security-Policy']!);

  // Customer documents (ID photos, PDFs) get the strictest policy: nothing in them may run or load.
  // Set here because headers from this proxy replace the ones a route sets itself.
  if (request.nextUrl.pathname.startsWith('/api/kyc/file/') || request.nextUrl.pathname.startsWith('/api/partner-materials/') || request.nextUrl.pathname === '/api/avatar' || request.nextUrl.pathname.startsWith('/api/public/snapshots/')) {
    headers['Content-Security-Policy'] = DOCUMENT_CSP;
  }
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
