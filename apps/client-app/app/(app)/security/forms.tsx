'use client';
import { useActionState, useEffect, useState, type ChangeEvent } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Button, TextField, Banner, useUI } from '@helogen/ui';
import { reauthAction, startTotpAction, confirmTotpAction, phishCodeAction, changePasswordAction, newCodesAction, type SecState } from './actions';
import { addPasskey, passkeysSupported } from '@/lib/webauthn-browser';

const initial: SecState = {};

function Submit({ children, variant = 'primary' }: { children: string; variant?: 'primary' | 'secondary' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" variant={variant} loading={pending}>{children}</Button>;
}

/** Codes are shown once; the page refreshes only after the person confirms they saved them. */
function CodesSaved() {
  const { t } = useUI();
  const router = useRouter();
  return <div><Button onClick={() => router.refresh()}>{t('sec.codes.saved')}</Button></div>;
}

/** "Confirm it is you": password, or the app code once two-step is on. */
export function ReauthForm({ useCode }: { useCode: boolean }) {
  const { t } = useUI();
  const router = useRouter();
  const [state, action] = useActionState(reauthAction, initial);
  // Used on several pages: reload whichever page this is so the unlocked forms appear.
  useEffect(() => { if (state.ok) router.refresh(); }, [state, router]);
  return (
    <form action={action} className="stack" noValidate>
      {state.message ? <Banner tone="error" title={state.message} /> : null}
      {useCode ? (
        <TextField label={t('auth.mfa.code')} name="code" autoComplete="one-time-code" inputMode="numeric" maxLength={7} numeric required />
      ) : (
        <TextField label={t('auth.password')} name="password" type="password" autoComplete="current-password" maxLength={256} required />
      )}
      <div><Submit>{t('sec.confirm.submit')}</Submit></div>
    </form>
  );
}

export function TotpSetup() {
  const { t } = useUI();
  const [started, start] = useActionState(startTotpAction, initial);
  const [done, confirm] = useActionState(confirmTotpAction, initial);
  if (done.codes) {
    return (
      <div className="stack">
        <Banner tone="success" title={t('sec.codes.title')}>{t('sec.codes.lead')}</Banner>
        <ul className="codes" aria-label={t('sec.codes.title')}>{done.codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <CodesSaved />
      </div>
    );
  }
  if (!started.secret) {
    return (
      <form action={start}>
        {started.needReauth ? <Banner tone="pending" title={t('sec.confirm.title')} /> : null}
        <Submit>{t('sec.totp.start')}</Submit>
      </form>
    );
  }
  const grouped = started.secret.match(/.{1,4}/g)!.join(' ');
  return (
    <div className="stack">
      <p>{t('sec.totp.step1')}</p>
      <div className="secret" aria-label="Setup key">{grouped}</div>
      <a className="link" href={started.uri}>{t('sec.totp.openApp')}</a>
      <p>{t('sec.totp.step2')}</p>
      <form action={confirm} className="stack" noValidate>
        {done.message ? <Banner tone="error" title={done.message} /> : null}
        {done.needReauth ? <Banner tone="pending" title={t('sec.confirm.title')} /> : null}
        <TextField label={t('auth.mfa.code')} name="code" autoComplete="one-time-code" inputMode="numeric" maxLength={7} numeric required />
        <div><Submit>{t('sec.totp.finish')}</Submit></div>
      </form>
    </div>
  );
}

export function AddPasskey() {
  const { t } = useUI();
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="stack">
      {error ? <Banner tone="error" title={error} /> : null}
      <TextField label={t('sec.passkeys.name')} value={name} onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)} maxLength={60} placeholder="My phone" />
      <div>
        <Button
          variant="secondary"
          disabled={!name.trim()}
          onClick={async () => {
            setError(null);
            if (!passkeysSupported()) return setError(t('msg.passkeyFailed'));
            try { await addPasskey(name.trim()); setName(''); router.refresh(); } catch { setError(t('msg.passkeyFailed')); }
          }}
        >
          {t('sec.passkeys.add')}
        </Button>
      </div>
    </div>
  );
}

export function PhishCodeForm({ current }: { current: string | null }) {
  const { t } = useUI();
  const [state, action] = useActionState(phishCodeAction, initial);
  return (
    <form action={action} className="stack" noValidate key={current ?? ''}>
      {state.message ? <Banner tone={state.ok ? 'success' : 'error'} title={state.message} /> : null}
      {state.needReauth ? <Banner tone="pending" title={t('sec.confirm.title')} /> : null}
      <TextField label={t('sec.phish.title')} name="code" defaultValue={current ?? ''} maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
      <div><Submit variant="secondary">{t('sec.phish.save')}</Submit></div>
    </form>
  );
}

export function ChangePasswordForm() {
  const { t } = useUI();
  const [state, action] = useActionState(changePasswordAction, initial);
  const e = state.errors ?? {};
  return (
    <form action={action} className="stack" noValidate key={state.ok ? 'done' : 'form'}>
      {state.ok ? <Banner tone="success" title={state.message ?? ''} /> : null}
      {e.form ? <Banner tone="error" title={e.form} /> : null}
      <TextField label={t('sec.password.current')} name="current" type="password" autoComplete="current-password" maxLength={256} required error={e.password} />
      <TextField label={t('sec.password.new')} name="next" type="password" autoComplete="new-password" maxLength={256} required hint={t('auth.password.hint')} />
      <div><Submit variant="secondary">{t('sec.password.save')}</Submit></div>
    </form>
  );
}

export function NewCodesButton() {
  const { t } = useUI();
  const [state, action] = useActionState(newCodesAction, initial);
  if (state.codes) {
    return (
      <div className="stack">
        <Banner tone="success" title={t('sec.codes.title')}>{t('sec.codes.lead')}</Banner>
        <ul className="codes">{state.codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <CodesSaved />
      </div>
    );
  }
  return <form action={action}><Submit variant="secondary">{t('sec.codes.new')}</Submit></form>;
}
