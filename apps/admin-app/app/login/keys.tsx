'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Banner, Button, TextField } from '@helogen/ui';
import { signInWithKey, enrollKey } from '@/lib/webauthn-browser';
import { ActionForm, Submit } from '../components/forms';
import { devLinkAction, passwordSignInAction } from '../actions';

/** `secondary`: shown under the email sign-in (development), so only one button is the main one. */
export function KeySignIn({ secondary = false }: { secondary?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="stack">
      {error ? <Banner tone="error" title={error} /> : null}
      <Button size="lg" variant={secondary ? 'secondary' : 'primary'} loading={busy} onClick={async () => {
        setBusy(true); setError(null);
        try { await signInWithKey(); router.push('/'); router.refresh(); } catch (e) { setError((e as Error).message === 'cancelled' ? 'Cancelled.' : (e as Error).message); } finally { setBusy(false); }
      }}>Sign in with security key</Button>
    </div>
  );
}

export function PasswordSignIn() {
  return (
    <ActionForm action={passwordSignInAction}>
      <TextField label="Email" name="email" type="email" autoComplete="username" maxLength={254} required />
      <TextField label="Password" name="password" type="password" autoComplete="current-password" maxLength={256} required />
      <Submit>Sign in</Submit>
    </ActionForm>
  );
}

export function DevLink() {
  return (
    <ActionForm action={devLinkAction}>
      <TextField label="Staff email (development only)" name="email" type="email" autoComplete="username" maxLength={254} />
      <div><Submit variant="secondary">Send test sign-in link to the log</Submit></div>
    </ActionForm>
  );
}

export function EnrollButton({ token }: { token: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  if (state === 'done') return <Banner tone="success" title="Security key registered. You can sign in now."><a href="/login">Go to sign-in →</a></Banner>;
  return (
    <div className="stack">
      {error ? <Banner tone="error" title={error} /> : null}
      <Button size="lg" loading={state === 'busy'} onClick={async () => {
        setState('busy'); setError(null);
        try { await enrollKey(token); setState('done'); } catch (e) { setError((e as Error).message === 'cancelled' ? 'Cancelled.' : (e as Error).message); setState('idle'); }
      }}>Register my security key</Button>
    </div>
  );
}
