// Google sends the browser back here. Every check is in GoogleSignIn (state, PKCE, signature, claims) and in the
// identity service (account rules). The answer is a tiny page that moves on by itself: that next step is a
// same-site navigation, so the strict sign-in cookies set here are sent with it.
import { t } from '@helogen/ui';
import { google, takeAttempt } from '@/lib/google';
import { completeGoogle, googleBack, withParam } from '@/lib/google-complete';

function go(path: string): Response {
  const p = path.replace(/[^A-Za-z0-9\-._~/?=&%]/g, '');
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=${p}"><title>${t('en', 'brand.site').replace(/[<>&"]/g, '')}</title><p><a href="${p}">Continue</a></p>`, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  });
}

export async function GET(request: Request): Promise<Response> {
  const g = google();
  if (!g) return go('/login');
  const attempt = await takeAttempt();
  const r = await g.finish(attempt, new URL(request.url).searchParams);
  if (!r.ok) return go(withParam(googleBack(attempt), `google=${r.error === 'denied' ? 'cancelled' : 'failed'}`));
  return go(await completeGoogle(attempt!, r.profile));
}
