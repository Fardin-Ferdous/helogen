// Sign in with Google through Firebase (owner, 2026-12-08). The browser posts the Firebase ID token it got from the
// Google popup (same-origin JSON only). Every check is on the server: the token's signature and claims
// (FirebaseTokenVerifier), one use per token, rate limits, then the same account rules as the direct Google sign-in.
//  - intent "login": from the sign-in and sign-up pages (no session needed);
//  - intent "link" / "reauth": only with the sealed attempt cookie made by /api/auth/google/start (state must match),
//    so connecting Google still needs a recent password or code check, exactly like before.
import { createHash } from 'node:crypto';
import { RateLimiter, safeEqual, randomToken, type GoogleAttempt } from '@helogen/identity';
import { json, guarded } from '@/lib/api';
import { firebaseGoogle, takeAttempt } from '@/lib/google';
import { completeGoogle, googleBack, withParam } from '@/lib/google-complete';
import { currentUser, requestContext } from '@/lib/session';
import { deps } from '@/lib/deps';
import { homePath } from '@/lib/look';

const LIMIT = { name: 'google-firebase', max: 20, windowMs: 60_000 } as const;
const safeNext = (s: unknown) => (typeof s === 'string' && /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%]{0,200}$/.test(s) ? s : homePath());

export async function POST(request: Request): Promise<Response> {
  return guarded(request, async (body) => {
    const fb = firebaseGoogle();
    if (!fb) return json({ ok: false, error: 'not_found' }, 404);
    const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const d = await deps();
    const ctx = await requestContext();
    const who = ctx.ip ?? ctx.deviceId ?? 'unknown';
    if (!(await new RateLimiter(d.store).hit(LIMIT, who)).allowed) return json({ ok: false, go: '/login?google=limited' }, 429);

    // Which try is this? Sign-in needs none; connecting Google / confirming it is you needs the sealed cookie.
    let attempt: GoogleAttempt | null;
    if (b.intent === 'link' || b.intent === 'reauth') {
      attempt = await takeAttempt();
      if (!attempt || attempt.intent !== b.intent || typeof b.state !== 'string' || !safeEqual(b.state, attempt.state) || Date.now() - attempt.startedAt > 10 * 60_000) {
        return json({ ok: false, go: withParam(googleBack(attempt), 'google=failed') }, 400);
      }
    } else {
      if (await currentUser()) return json({ ok: true, go: homePath() });
      attempt = { state: randomToken(32), nonce: randomToken(32), verifier: randomToken(48), intent: 'login', next: safeNext(b.next), startedAt: Date.now() };
    }

    const r = await fb.verifier.verify(b.idToken);
    if (!r.ok) return json({ ok: false, go: withParam(googleBack(attempt), `google=${r.error === 'keys' ? 'down' : 'failed'}`) }, r.error === 'keys' ? 503 : 401);
    // One use per token: a copied token cannot open a second session.
    const used = await d.store.incr(`fb-token:${createHash('sha256').update(String(b.idToken)).digest('hex')}`, 2 * 60 * 60_000);
    if (used !== 1) return json({ ok: false, go: withParam(googleBack(attempt), 'google=failed') }, 409);
    return json({ ok: true, go: await completeGoogle(attempt, r.profile) });
  });
}
