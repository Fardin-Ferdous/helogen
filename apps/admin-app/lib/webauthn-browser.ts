// Browser side of staff security keys. Talks to /api/auth/* (same origin, JSON).
const b64u = {
  enc: (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)),
};

async function post<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), credentials: 'same-origin' });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(data.error ?? 'failed');
  return data;
}

export async function signInWithKey(): Promise<void> {
  const opt = await post<{ challengeId: string; challenge: string; rpId: string; timeoutMs: number }>('/api/auth/login-options');
  const cred = (await navigator.credentials.get({
    publicKey: { challenge: b64u.dec(opt.challenge), rpId: opt.rpId, timeout: opt.timeoutMs, userVerification: 'required', allowCredentials: [] },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('cancelled');
  const res = cred.response as AuthenticatorAssertionResponse;
  await post('/api/auth/login-verify', { challengeId: opt.challengeId, credentialId: cred.id, clientDataJSON: b64u.enc(res.clientDataJSON), authenticatorData: b64u.enc(res.authenticatorData), signature: b64u.enc(res.signature) });
}

export async function enrollKey(token: string): Promise<void> {
  const opt = await post<{ challengeId: string; challenge: string; rp: { id: string; name: string }; user: { id: string; name: string; displayName: string };
    authenticatorSelection: AuthenticatorSelectionCriteria; attestation: AttestationConveyancePreference }>('/api/auth/enroll-options', { token });
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: b64u.dec(opt.challenge), rp: opt.rp,
      user: { id: b64u.dec(opt.user.id), name: opt.user.name, displayName: opt.user.displayName },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: opt.authenticatorSelection, attestation: opt.attestation, timeout: 300_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('cancelled');
  const res = cred.response as AuthenticatorAttestationResponse;
  await post('/api/auth/enroll-verify', { token, challengeId: opt.challengeId, clientDataJSON: b64u.enc(res.clientDataJSON), attestationObject: b64u.enc(res.attestationObject) });
}
