/**
 * Sign in with Google (OpenID Connect, authorization code flow with PKCE).
 *
 * What makes it safe:
 *  - state (stops login CSRF), nonce (stops ID-token replay) and a PKCE verifier (stops code theft) are random per
 *    try and kept only in a short, sealed, HttpOnly cookie on the customer's browser;
 *  - the code is swapped for tokens server-to-server with the client secret, over HTTPS, no redirects, 8 s timeout;
 *  - the ID token's RS256 signature is checked against Google's published keys, and iss, aud, azp, exp, iat, nonce
 *    and email_verified are all checked; we only trust Google's stable account id ("sub"), never the email alone.
 */
import { createHash, createPublicKey, verify as verifySig } from 'node:crypto';
import { randomToken, safeEqual } from './crypto.ts';

type JsonWebKey = { kty?: string; n?: string; e?: string; kid?: string; [k: string]: unknown };

export const GOOGLE = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token', // secret-scan:allow public Google endpoint address, not a secret
  keys: 'https://www.googleapis.com/oauth2/v3/certs',
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
} as const;

export interface GoogleProfile { subject: string; email: string; name: string | null }
/** What the browser keeps (sealed) between leaving for Google and coming back. */
export interface GoogleAttempt { state: string; nonce: string; verifier: string; intent: 'login' | 'link' | 'reauth'; next: string; startedAt: number }
export type GoogleError = 'state' | 'denied' | 'exchange' | 'token' | 'unverified_email' | 'expired';

export class GoogleSignIn {
  private keyCache: { at: number; keys: (JsonWebKey & { kid?: string })[] } | null = null;
  constructor(private readonly cfg: { clientId: string; clientSecret: string; redirectUri: string; fetchImpl?: typeof fetch; now?: () => number }) {
    if (!/^[0-9A-Za-z._-]{10,200}\.apps\.googleusercontent\.com$/.test(cfg.clientId)) throw new Error('GOOGLE_CLIENT_ID looks wrong');
    if (cfg.clientSecret.length < 10) throw new Error('GOOGLE_CLIENT_SECRET looks wrong');
    if (!/^https?:\/\//.test(cfg.redirectUri)) throw new Error('Google redirect address must be absolute');
  }
  private get now() { return this.cfg.now?.() ?? Date.now(); }
  private fetch(url: string, init: RequestInit = {}) { return (this.cfg.fetchImpl ?? fetch)(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8_000) }); }

  /** A fresh try: the values to keep in the sealed cookie, and the Google address to send the browser to. */
  start(intent: GoogleAttempt['intent'], next: string): { attempt: GoogleAttempt; url: string } {
    const attempt: GoogleAttempt = { state: randomToken(32), nonce: randomToken(32), verifier: randomToken(48), intent, next, startedAt: this.now };
    const challenge = createHash('sha256').update(attempt.verifier).digest('base64url');
    const q = new URLSearchParams({
      client_id: this.cfg.clientId, redirect_uri: this.cfg.redirectUri, response_type: 'code', scope: 'openid email profile',
      state: attempt.state, nonce: attempt.nonce, code_challenge: challenge, code_challenge_method: 'S256',
      prompt: intent === 'login' ? 'select_account' : 'login', access_type: 'online',
    });
    return { attempt, url: `${GOOGLE.auth}?${q}` };
  }

  /** Google sent the browser back: check everything, then return who it is. */
  async finish(attempt: GoogleAttempt | null, params: URLSearchParams): Promise<{ ok: true; profile: GoogleProfile } | { ok: false; error: GoogleError }> {
    if (!attempt) return { ok: false, error: 'state' };
    if (this.now - attempt.startedAt > 10 * 60_000) return { ok: false, error: 'expired' };
    const state = params.get('state') ?? '';
    if (!safeEqual(state, attempt.state)) return { ok: false, error: 'state' };
    if (params.get('error')) return { ok: false, error: 'denied' };
    const code = params.get('code') ?? '';
    if (!/^[\x21-\x7e]{10,512}$/.test(code)) return { ok: false, error: 'exchange' };

    let idToken: string;
    try {
      const res = await this.fetch(GOOGLE.token, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ code, client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret, redirect_uri: this.cfg.redirectUri, grant_type: 'authorization_code', code_verifier: attempt.verifier }),
      });
      const body = (await res.json().catch(() => null)) as { id_token?: unknown } | null;
      if (!res.ok || typeof body?.id_token !== 'string' || body.id_token.length > 8192) return { ok: false, error: 'exchange' };
      idToken = body.id_token;
    } catch { return { ok: false, error: 'exchange' }; }

    const claims = await this.verifyIdToken(idToken, attempt.nonce);
    if (!claims) return { ok: false, error: 'token' };
    if (claims.email_verified !== true || typeof claims.email !== 'string') return { ok: false, error: 'unverified_email' };
    const email = claims.email.normalize('NFKC').toLowerCase();
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return { ok: false, error: 'unverified_email' };
    const name = typeof claims.name === 'string' ? claims.name.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩<>]/g, '').slice(0, 100) || null : null;
    return { ok: true, profile: { subject: String(claims.sub), email, name } };
  }

  /** RS256 signature with Google's keys + every claim we rely on. Returns the claims or null. */
  async verifyIdToken(jwt: string, nonce: string): Promise<Record<string, unknown> | null> {
    const parts = jwt.split('.');
    if (parts.length !== 3 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return null;
    let header: { alg?: unknown; kid?: unknown }, claims: Record<string, unknown>;
    try {
      header = JSON.parse(Buffer.from(parts[0]!, 'base64url').toString('utf8'));
      claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'));
    } catch { return null; }
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null; // never "none" or HS256
    const key = await this.key(header.kid);
    if (!key) return null;
    let good: boolean;
    try { good = verifySig('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key, format: 'jwk' }), Buffer.from(parts[2]!, 'base64url')); } catch { return null; }
    if (!good) return null;
    const nowS = Math.floor(this.now / 1000);
    const ok = (GOOGLE.issuers as readonly string[]).includes(String(claims.iss))
      && claims.aud === this.cfg.clientId
      && (claims.azp === undefined || claims.azp === this.cfg.clientId)
      && typeof claims.exp === 'number' && claims.exp > nowS - 30
      && typeof claims.iat === 'number' && claims.iat < nowS + 300 && claims.iat > nowS - 3600
      && typeof claims.nonce === 'string' && safeEqual(claims.nonce, nonce)
      && typeof claims.sub === 'string' && /^[A-Za-z0-9_-]{1,255}$/.test(claims.sub);
    return ok ? claims : null;
  }

  private async key(kid: string): Promise<JsonWebKey | null> {
    const fresh = this.keyCache && this.now - this.keyCache.at < 60 * 60_000;
    let k = fresh ? this.keyCache!.keys.find((x) => x.kid === kid) : undefined;
    if (!k) {
      // Unknown key id: Google may have rotated its keys — fetch once more (at most every 60 s).
      if (this.keyCache && this.now - this.keyCache.at < 60_000 && fresh) return null;
      try {
        const res = await this.fetch(GOOGLE.keys, { headers: { accept: 'application/json' } });
        const body = (await res.json()) as { keys?: unknown };
        if (!res.ok || !Array.isArray(body.keys)) return null;
        this.keyCache = { at: this.now, keys: (body.keys as (JsonWebKey & { kid?: string })[]).filter((x) => x && x.kty === 'RSA' && typeof x.kid === 'string') };
      } catch { return null; }
      k = this.keyCache.keys.find((x) => x.kid === kid);
    }
    return k ? { kty: k.kty, n: k.n, e: k.e } : null;
  }
}

/** The callback path Google sends the browser back to. Register exactly `<origin>/api/auth/google/callback`. */
export const GOOGLE_CALLBACK_PATH = '/api/auth/google/callback';
/**
 * The redirect URI to register in Google Cloud and send in each sign-in. GOOGLE_REDIRECT_URI is optional: when set it
 * must be this site's own callback (same origin as WEB_ORIGIN, the exact path, https in production, no query or
 * fragment), because the sign-in state cookie is only readable on this site. Anything else is refused at start-up.
 */
export function googleRedirectUri(webOrigin: string, configured: string | undefined, production: boolean): string {
  const origin = new URL(webOrigin).origin;
  const expected = `${origin}${GOOGLE_CALLBACK_PATH}`;
  if (!configured) return expected;
  let u: URL;
  try { u = new URL(configured); } catch { throw new Error('GOOGLE_REDIRECT_URI is not a valid address'); }
  if (production && u.protocol !== 'https:') throw new Error('GOOGLE_REDIRECT_URI must be https in production');
  if (u.origin !== origin) throw new Error(`GOOGLE_REDIRECT_URI must be on this site (${origin})`);
  if (u.pathname !== GOOGLE_CALLBACK_PATH || u.search || u.hash || u.username || u.password) throw new Error(`GOOGLE_REDIRECT_URI must be exactly ${expected}`);
  return expected;
}
