/**
 * Sign in with Google for this server.
 *  - GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET set → the real Google (OpenID Connect, PKCE, signed ID token).
 *  - FIREBASE_* set → Google through Firebase Authentication.
 *  - Neither set → no Google button (there is no stand-in Google page).
 */
import { GoogleSignIn, googleRedirectUri, FirebaseTokenVerifier, randomToken, type GoogleAttempt, type GoogleProfile, type GoogleError } from '@helogen/identity';
import { createHash } from 'node:crypto';
import type { IntegrationStore } from '@helogen/config';
import { env } from './env';
import { integrations } from './integrations';
import { deps } from './deps';
import { readCookie, setGoogleCookie, clearCookie } from './session';

export interface GoogleLike {
  mode: 'real' | 'firebase';
  start(intent: GoogleAttempt['intent'], next: string): { attempt: GoogleAttempt; url: string };
  finish(attempt: GoogleAttempt | null, params: URLSearchParams): Promise<{ ok: true; profile: GoogleProfile } | { ok: false; error: GoogleError }>;
}

/** Public Firebase web config for the browser (none of it is secret). */
export interface FirebaseWebConfig { apiKey: string; authDomain: string; projectId: string; appId: string }

/**
 * Google through Firebase Authentication: the browser signs in with a Firebase popup and posts the Firebase ID token
 * to /api/auth/google/firebase, which checks it here. Connecting Google and confirming it is you (link / reauth)
 * start at /api/auth/google/start like the other modes and land on /google-firebase, whose button opens the popup.
 */
class FirebaseGoogle implements GoogleLike {
  mode = 'firebase' as const;
  readonly verifier: FirebaseTokenVerifier;
  constructor(readonly config: FirebaseWebConfig) { this.verifier = new FirebaseTokenVerifier({ projectId: config.projectId }); }
  start(intent: GoogleAttempt['intent'], next: string) {
    const attempt: GoogleAttempt = { state: randomToken(32), nonce: randomToken(32), verifier: randomToken(48), intent, next, startedAt: Date.now() };
    return { attempt, url: `/google-firebase?state=${attempt.state}` };
  }
  /** The redirect callback is not used in this mode. */
  async finish(): Promise<{ ok: false; error: GoogleError }> { return { ok: false, error: 'exchange' }; }
}

// Read from the API integrations page (or GOOGLE_* / FIREBASE_* in the environment). Rebuilt when an admin changes
// them; the settings are cached for 5 seconds and loaded when the server starts.
// Checked when the server starts: a wrong GOOGLE_REDIRECT_URI stops the app instead of failing at sign-in.
export const REDIRECT_URI = googleRedirectUri(env.WEB_ORIGIN, env.GOOGLE_REDIRECT_URI, env.NODE_ENV === 'production');
let built: { sig: string; g: GoogleLike | null } | null = null;
void integrations();
function current(): { google: Record<string, string> | null; firebase: Record<string, string> | null } {
  const store = (globalThis as { __helogenIntegrationsReady?: IntegrationStore }).__helogenIntegrationsReady;
  const pick = (slot: string, envVals: Record<string, string | undefined>, keys: string[]) => {
    if (store) { const a = store.peek(slot); return a.on ? a.values : null; }
    return keys.every((k) => envVals[k]) ? (envVals as Record<string, string>) : null; // before the store is ready
  };
  return {
    google: pick('google', { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }, ['clientId', 'clientSecret']),
    firebase: pick('firebase', { apiKey: env.FIREBASE_API_KEY, authDomain: env.FIREBASE_AUTH_DOMAIN, projectId: env.FIREBASE_PROJECT_ID, appId: env.FIREBASE_APP_ID }, ['apiKey', 'authDomain', 'projectId', 'appId']),
  };
}
export function google(): GoogleLike | null {
  const c = current();
  const sig = createHash('sha256').update(JSON.stringify(c)).digest('hex');
  if (built?.sig === sig) return built.g;
  let g: GoogleLike | null = null;
  if (c.google) {
    const real = new GoogleSignIn({ clientId: c.google.clientId!, clientSecret: c.google.clientSecret!, redirectUri: REDIRECT_URI });
    g = { mode: 'real', start: (i, n) => real.start(i, n), finish: (a, p) => real.finish(a, p) };
  } else if (c.firebase) {
    g = new FirebaseGoogle({ apiKey: c.firebase.apiKey!, authDomain: c.firebase.authDomain!, projectId: c.firebase.projectId!, appId: c.firebase.appId! });
  }
  built = { sig, g };
  return g;
}
export function firebaseGoogle(): FirebaseGoogle | null { const g = google(); return g instanceof FirebaseGoogle ? g : null; }
/** What the Google button needs in the browser: the mode, and the public Firebase config in Firebase mode. */
export function googleButton(): { mode: GoogleLike['mode']; firebase?: FirebaseWebConfig } | null {
  const g = google();
  if (!g) return null;
  return g instanceof FirebaseGoogle ? { mode: g.mode, firebase: g.config } : { mode: g.mode };
}

/* The try is kept sealed (encrypted + tamper-proof) in a 10-minute cookie on this browser only. */
const AAD = 'google-attempt';
export async function keepAttempt(a: GoogleAttempt) {
  await setGoogleCookie('google', (await deps()).cipher.encrypt(JSON.stringify(a), AAD), 600);
}
export async function takeAttempt(): Promise<GoogleAttempt | null> {
  const raw = await readCookie('google');
  await clearCookie('google'); // one use
  if (!raw || raw.length > 2000) return null;
  try {
    const a = JSON.parse((await deps()).cipher.decrypt(raw, AAD)) as GoogleAttempt;
    return ['login', 'link', 'reauth'].includes(a.intent) ? a : null;
  } catch { return null; }
}
