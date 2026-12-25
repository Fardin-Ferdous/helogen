// Browser side of passkeys. Talks to /api/auth/passkey/* (same origin, JSON).
const b64u = {
  enc: (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)),
};

export const passkeysSupported = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

async function post<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), credentials: 'same-origin' });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(data.error ?? 'failed');
  return data;
}

/** Passwordless sign-in. Returns where to go next. */
export async function signInWithPasskey(): Promise<string> {
  const opt = await post<{ challenge: string; rpId: string; timeoutMs: number }>('/api/auth/passkey/login/options');
  const cred = (await navigator.credentials.get({
    publicKey: { challenge: b64u.dec(opt.challenge), rpId: opt.rpId, timeout: opt.timeoutMs, userVerification: 'required', allowCredentials: [] },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('cancelled');
  const res = cred.response as AuthenticatorAssertionResponse;
  const out = await post<{ next: string }>('/api/auth/passkey/login/verify', {
    credentialId: cred.id,
    clientDataJSON: b64u.enc(res.clientDataJSON),
    authenticatorData: b64u.enc(res.authenticatorData),
    signature: b64u.enc(res.signature),
  });
  return out.next;
}

/** Adds a passkey to the signed-in account (needs a recent "confirm it is you"). */
export async function addPasskey(name: string): Promise<void> {
  const opt = await post<{ challenge: string; rp: { id: string; name: string }; user: { id: string; name: string }; excludeCredentials: string[] }>('/api/auth/passkey/register/options');
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: b64u.dec(opt.challenge),
      rp: opt.rp,
      user: { id: b64u.dec(opt.user.id), name: opt.user.name, displayName: opt.user.name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: opt.excludeCredentials.map((id) => ({ type: 'public-key' as const, id: b64u.dec(id) })),
      attestation: 'none',
      timeout: 300_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('cancelled');
  const res = cred.response as AuthenticatorAttestationResponse;
  await post('/api/auth/passkey/register/verify', { clientDataJSON: b64u.enc(res.clientDataJSON), attestationObject: b64u.enc(res.attestationObject), name });
}
