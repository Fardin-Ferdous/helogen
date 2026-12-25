'use client';
// "Continue with Google" through Firebase (owner, 2026-12-08). Same button look as before (UI lock): only what it
// does is new. Firebase is loaded when the page opens, so the popup opens right on the click (browsers block popups
// that open later). The browser sends only the Firebase ID token; the server checks it and decides everything.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Auth, GoogleAuthProvider } from 'firebase/auth';
import { Banner, useUI } from '@helogen/ui';

export interface FirebaseWebConfig { apiKey: string; authDomain: string; projectId: string; appId: string }

export function FirebaseGoogleButton({ config, intent = 'login', next, state, children }: {
  config: FirebaseWebConfig; intent?: 'login' | 'link' | 'reauth'; next?: string; state?: string; children: ReactNode;
}) {
  const { t } = useUI();
  const fb = useRef<{ auth: Auth; provider: GoogleAuthProvider; mod: typeof import('firebase/auth') } | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [help, setHelp] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [{ initializeApp, getApps }, mod] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
      const app = getApps()[0] ?? initializeApp(config);
      const auth = mod.getAuth(app);
      // Keep nothing from Firebase in this browser: our own HttpOnly cookie is the only session (CLAUDE.md 11).
      await mod.setPersistence(auth, mod.inMemoryPersistence);
      const provider = new mod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      if (alive) { fb.current = { auth, provider, mod }; setReady(true); }
    })().catch(() => { if (alive) setError(t('auth.google.down')); });
    return () => { alive = false; };
  }, [config, t]);

  const go = async () => {
    const f = fb.current;
    if (!f || busy) return;
    setBusy(true); setError(null); setCode(null); setHelp(null);
    try {
      const cred = await f.mod.signInWithPopup(f.auth, f.provider);
      const idToken = await cred.user.getIdToken();
      await f.mod.signOut(f.auth); // forget it in Firebase at once; only the server session counts
      const r = await fetch('/api/auth/google/firebase', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken, intent, next, state }),
      });
      const j = (await r.json().catch(() => ({}))) as { go?: string };
      const to = typeof j.go === 'string' && /^\/(?![/\\])/.test(j.go) ? j.go : '/login?google=failed';
      window.location.assign(to);
    } catch (e) {
      const raw = (e as { code?: unknown })?.code;
      // Firebase error codes are short public names (no personal data); shown so a failure can be told apart.
      const code = typeof raw === 'string' && /^auth\/[a-z-]{3,60}$/.test(raw) ? raw : '';
      // A window that "closed" on its own after the account was picked usually means the browser blocked the
      // Firebase helper's third-party storage: say that, instead of "cancelled".
      const closed = code === 'auth/popup-closed-by-user';
      setError(code === 'auth/popup-blocked' ? t('auth.google.popup')
        : closed ? t('auth.google.closed')
        : code === 'auth/cancelled-popup-request' ? t('auth.google.cancelled')
        : code === 'auth/unauthorized-domain' || code === 'auth/operation-not-allowed' ? t('auth.google.setup')
        : t('auth.google.failed'));
      setHelp(closed || code === 'auth/web-storage-unsupported' || code === 'auth/network-request-failed' || code === 'auth/internal-error' ? t('auth.google.closedHelp') : null);
      setCode(code || null);
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      {error ? <Banner tone="error" title={error}>{help || code ? <>{help ? <p>{help}</p> : null}{code ? <p className="small">{t('auth.google.code', { code })}</p> : null}</> : null}</Banner> : null}
      <button type="button" className="h-btn h-btn--secondary h-btn--lg h-btn--full" data-google="firebase" disabled={!ready || busy} aria-busy={busy} onClick={() => void go()}>
        {children}
      </button>
    </div>
  );
}
