/**
 * Sign in with Google through Firebase Authentication (owner, 2026-12-08).
 *
 * The browser signs in with Google in a Firebase popup and sends us only the Firebase ID token. We never trust the
 * browser's word: the token's RS256 signature is checked against Google's published Firebase keys, and iss, aud,
 * exp, iat, auth_time (a sign-in from the last few minutes), the sign-in provider (google.com) and email_verified are
 * all checked. We keep Google's own stable account id (firebase.identities['google.com'][0]), the same id the direct
 * Google sign-in uses, never the email alone. No service account or private key is needed for this.
 * Key downloads: 8 s timeout, 2 tries with backoff, and a short circuit breaker (CLAUDE.md 15).
 */
import { createPublicKey, verify as verifySig } from 'node:crypto';
import type { GoogleProfile } from './google.ts';

export const FIREBASE_KEYS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
type Jwk = { kty?: string; n?: string; e?: string; kid?: string; alg?: string };
export type FirebaseError = 'token' | 'provider' | 'unverified_email' | 'stale' | 'keys';

export class FirebaseTokenVerifier {
  private keyCache: { at: number; keys: Jwk[] } | null = null;
  private fails = 0;
  private openUntil = 0;
  constructor(private readonly cfg: { projectId: string; fetchImpl?: typeof fetch; now?: () => number; maxAuthAgeSeconds?: number }) {
    if (!/^[a-z0-9-]{4,40}$/.test(cfg.projectId)) throw new Error('FIREBASE_PROJECT_ID looks wrong');
  }
  private get now() { return this.cfg.now?.() ?? Date.now(); }

  /** Checks a Firebase ID token from the browser. Returns the Google profile behind it, or why it was refused. */
  async verify(idToken: unknown): Promise<{ ok: true; profile: GoogleProfile } | { ok: false; error: FirebaseError }> {
    if (typeof idToken !== 'string' || idToken.length > 4096) return { ok: false, error: 'token' };
    const parts = idToken.split('.');
    if (parts.length !== 3 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return { ok: false, error: 'token' };
    let header: { alg?: unknown; kid?: unknown }, c: Record<string, unknown>;
    try {
      header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8'));
      c = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'));
    } catch { return { ok: false, error: 'token' }; }
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length > 100) return { ok: false, error: 'token' }; // never "none" or HS256
    const key = await this.key(header.kid);
    if (key === 'down') return { ok: false, error: 'keys' };
    if (!key) return { ok: false, error: 'token' };
    let good: boolean;
    try { good = verifySig('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key, format: 'jwk' }), Buffer.from(parts[2]!, 'base64url')); } catch { return { ok: false, error: 'token' }; }
    if (!good) return { ok: false, error: 'token' };

    const nowS = Math.floor(this.now / 1000);
    const p = this.cfg.projectId;
    const claimsOk = c.iss === `https://securetoken.google.com/${p}` && c.aud === p
      && typeof c.exp === 'number' && c.exp > nowS - 30
      && typeof c.iat === 'number' && c.iat < nowS + 300
      && typeof c.auth_time === 'number' && c.auth_time < nowS + 300
      && typeof c.sub === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(c.sub);
    if (!claimsOk) return { ok: false, error: 'token' };
    // Only a sign-in made just now (stops an old, leaked token from opening a session later).
    if ((c.auth_time as number) < nowS - (this.cfg.maxAuthAgeSeconds ?? 300)) return { ok: false, error: 'stale' };
    const fb = (c.firebase ?? {}) as { sign_in_provider?: unknown; identities?: Record<string, unknown> };
    const ids = fb.identities?.['google.com'];
    const googleId = Array.isArray(ids) && typeof ids[0] === 'string' ? ids[0] : null;
    if (fb.sign_in_provider !== 'google.com' || !googleId || !/^[A-Za-z0-9_-]{1,255}$/.test(googleId)) return { ok: false, error: 'provider' };
    const email = typeof c.email === 'string' ? c.email.trim().toLowerCase() : '';
    if (c.email_verified !== true || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) || email.length > 254) return { ok: false, error: 'unverified_email' };
    const name = typeof c.name === 'string' ? c.name.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 100) || null : null;
    return { ok: true, profile: { subject: googleId, email, name } };
  }

  private async key(kid: string): Promise<Jwk | null | 'down'> {
    const fresh = this.keyCache && this.now - this.keyCache.at < 60 * 60_000;
    let k = fresh ? this.keyCache!.keys.find((x) => x.kid === kid) : undefined;
    if (k) return { kty: k.kty, n: k.n, e: k.e };
    // Unknown key id: Google may have rotated its keys. Fetch again, at most once a minute.
    if (fresh && this.now - this.keyCache!.at < 60_000) return null;
    const keys = await this.download();
    if (!keys) return this.keyCache ? null : 'down';
    this.keyCache = { at: this.now, keys };
    k = keys.find((x) => x.kid === kid);
    return k ? { kty: k.kty, n: k.n, e: k.e } : null;
  }

  private async download(): Promise<Jwk[] | null> {
    if (this.now < this.openUntil) return null; // breaker open: fail fast
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await new Promise((r) => setTimeout(r, 300));
      try {
        const res = await (this.cfg.fetchImpl ?? fetch)(FIREBASE_KEYS_URL, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(8_000) });
        const body = (await res.json()) as { keys?: unknown };
        if (!res.ok || !Array.isArray(body.keys)) continue;
        this.fails = 0;
        return (body.keys as Jwk[]).filter((x) => x && x.kty === 'RSA' && typeof x.kid === 'string');
      } catch { /* try again */ }
    }
    if (++this.fails >= 3) { this.openUntil = this.now + 30_000; this.fails = 0; }
    return null;
  }
}
