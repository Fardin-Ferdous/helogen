'use client';
// Sign-in forms. Work without JavaScript (plain form posts); JavaScript adds pending states and passkeys.
import { FirebaseGoogleButton, type FirebaseWebConfig } from './firebase-button';
import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, SelectField, Banner, useUI } from '@helogen/ui';
import { loginAction, mfaAction, signUpAction, googleSignUpAction, verifyEmailAction, forgotAction, resetAction, type AuthState } from './actions';
import { signInWithPasskey, passkeysSupported } from '@/lib/webauthn-browser';

const initial: AuthState = {};

function Submit({ children }: { children: string }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="lg" fullWidth loading={pending}>{children}</Button>;
}

function PasswordField({ name, autoComplete, error, hint }: { name: string; autoComplete: string; error?: string; hint?: string }) {
  const { t } = useUI();
  const [show, setShow] = useState(false);
  return (
    <div className="pw">
      <TextField label={t('auth.password')} name={name} type={show ? 'text' : 'password'} autoComplete={autoComplete} required maxLength={256} error={error} hint={hint} />
      <button type="button" className="pw__toggle" aria-pressed={show} onClick={() => setShow((s) => !s)}>{show ? t('auth.hide') : t('auth.show')}</button>
    </div>
  );
}

/** The documents a new customer agrees to, each on its own page (published on the staff portal's Legal documents). */
function LegalLinks({ t }: { t: (k: 'legal.name.client' | 'legal.name.privacy' | 'legal.name.risk') => string }) {
  return (
    <p className="small">
      <a className="link" href="/legal/client-agreement" target="_blank" rel="noopener">{t('legal.name.client')}</a> · <a className="link" href="/legal/privacy" target="_blank" rel="noopener">{t('legal.name.privacy')}</a> · <a className="link" href="/legal/risk" target="_blank" rel="noopener">{t('legal.name.risk')}</a>
    </p>
  );
}

/** "Continue with Google". In development without Google keys it opens the demo Google page (and says so). */
/** Google's four-colour mark (brand rule: unchanged). */
export function GoogleIcon() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.8-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.8 6.1C6.6 42.6 14.6 48 24 48z"/></svg>;
}

export type GoogleChoice = { mode: 'real' | 'firebase'; firebase?: FirebaseWebConfig } | null;
export function GoogleButton({ google, next }: { google: GoogleChoice; next?: string }) {
  const { t } = useUI();
  if (!google) return null;
  const mode = google.mode;
  const icon = <GoogleIcon />;
  if (mode === 'firebase' && google.firebase) {
    return <FirebaseGoogleButton config={google.firebase} next={next}>{icon}<span>{t('auth.google')}</span></FirebaseGoogleButton>;
  }
  const href = `/api/auth/google/start?intent=login${next ? `&next=${encodeURIComponent(next)}` : ''}`;
  return (
    <div className="stack">
      <a className="h-btn h-btn--secondary h-btn--lg h-btn--full" href={href} data-google={mode}>
        {icon}
        <span>{t('auth.google')}</span>
      </a>
    </div>
  );
}

export function LoginForm({ next, google }: { next?: string; google?: GoogleChoice }) {
  const { t } = useUI();
  const [state, action] = useActionState(loginAction, initial);
  const [pkError, setPkError] = useState<string | null>(null);
  return (
    <div className="stack">
      {state.message ? <Banner tone="error" title={state.message} /> : null}
      {pkError ? <Banner tone="error" title={pkError} /> : null}
      <form action={action} className="stack" noValidate>
        <input type="hidden" name="next" value={next ?? ''} />
        <TextField label={t('auth.email')} name="email" type="email" autoComplete="username webauthn" inputMode="email" required maxLength={254} defaultValue={state.values?.email} />
        <PasswordField name="password" autoComplete="current-password" />
        <div className="row row--between">
          <a className="link small" href="/forgot-password">{t('auth.login.forgot')}</a>
        </div>
        <Submit>{t('auth.login.submit')}</Submit>
      </form>
      <div className="or">{t('auth.or')}</div>
      <Button
        variant="secondary"
        size="lg"
        fullWidth
        onClick={async () => {
          setPkError(null);
          if (!passkeysSupported()) return setPkError(t('msg.passkeyFailed'));
          try { window.location.assign(await signInWithPasskey()); } catch { setPkError(t('msg.passkeyFailed')); }
        }}
      >
        {t('auth.login.passkey')}
      </Button>
      <GoogleButton google={google ?? null} next={next} />
      <p className="small">{t('auth.login.noAccount')} <a className="link" href="/signup">{t('auth.login.create')}</a></p>
    </div>
  );
}

export function MfaForm() {
  const { t } = useUI();
  const [state, action] = useActionState(mfaAction, initial);
  const [recovery, setRecovery] = useState(false);
  return (
    <div className="stack">
      {state.message ? <Banner tone="error" title={state.message} /> : null}
      <form action={action} className="stack" noValidate key={recovery ? 'r' : 't'}>
        <input type="hidden" name="method" value={recovery ? 'recovery' : 'totp'} />
        {recovery ? (
          <TextField label={t('auth.mfa.recovery')} name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={11} placeholder="XXXXX-XXXXX" />
        ) : (
          <TextField label={t('auth.mfa.code')} name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9 ]*" required maxLength={7} numeric autoFocus />
        )}
        <Submit>{t('auth.mfa.submit')}</Submit>
      </form>
      <button type="button" className="link small linkbtn" onClick={() => setRecovery((r) => !r)}>
        {recovery ? t('auth.mfa.useApp') : t('auth.mfa.useRecovery')}
      </button>
      <a className="link small" href="/login">{t('auth.back')}</a>
    </div>
  );
}

const COUNTRIES = [
  ['BD', 'Bangladesh'], ['IN', 'India'], ['PK', 'Pakistan'], ['NP', 'Nepal'], ['LK', 'Sri Lanka'], ['MY', 'Malaysia'], ['ID', 'Indonesia'],
  ['TH', 'Thailand'], ['VN', 'Vietnam'], ['PH', 'Philippines'], ['SG', 'Singapore'], ['AE', 'United Arab Emirates'], ['SA', 'Saudi Arabia'],
  ['EG', 'Egypt'], ['NG', 'Nigeria'], ['KE', 'Kenya'], ['ZA', 'South Africa'], ['TR', 'Türkiye'], ['GB', 'United Kingdom'], ['DE', 'Germany'],
  ['BR', 'Brazil'], ['MX', 'Mexico'], ['AU', 'Australia'],
] as const;

export function SignUpForm({ invite, google }: { invite?: string; google?: GoogleChoice } = {}) {
  const { t } = useUI();
  const [state, action] = useActionState(signUpAction, initial);
  if (state.ok) return <Banner tone="success" title={t('auth.checkEmail')}>{state.message}</Banner>;
  const e = state.errors ?? {};
  return (
    <div className="stack">
    {google ? <><GoogleButton google={google} /><div className="or">{t('auth.or')}</div></> : null}
    <form action={action} className="stack" noValidate>
      {e.form ? <Banner tone="error" title={e.form} /> : null}
      <SelectField label={t('auth.country')} name="country" required defaultValue={state.values?.country ?? 'BD'} error={e.country} options={COUNTRIES.map(([value, label]) => ({ value, label }))} />
      <TextField label={t('auth.email')} name="email" type="email" autoComplete="email" inputMode="email" required maxLength={254} defaultValue={state.values?.email} error={e.email} />
      <PasswordField name="password" autoComplete="new-password" error={e.password} hint={t('auth.password.hint')} />
      <TextField label={t('auth.partner')} name="partnerCode" autoComplete="off" maxLength={16} defaultValue={state.values?.partnerCode ?? invite} error={e.partnerCode} />
      <label className="check">
        <input type="checkbox" name="terms" required aria-invalid={e.termsAccepted ? true : undefined} />
        <span>{t('auth.terms')}{e.termsAccepted ? <><br /><strong style={{ color: 'var(--sell)' }}>{e.termsAccepted}</strong></> : null}</span>
      </label>
      <LegalLinks t={t} />
      <Submit>{t('auth.signup.submit')}</Submit>
      <p className="small">{t('auth.signup.have')} <a className="link" href="/login">{t('auth.login.submit')}</a></p>
    </form>
    </div>
  );
}

export function VerifyEmailForm({ token }: { token: string }) {
  const { t } = useUI();
  const [state, action] = useActionState(verifyEmailAction, initial);
  if (state.message) {
    return (
      <div className="stack">
        <Banner tone={state.ok ? 'success' : 'error'} title={state.message} />
        <a className="link" href="/login">{t('auth.back')}</a>
      </div>
    );
  }
  return (
    <form action={action} className="stack">
      <input type="hidden" name="token" value={token} />
      <Submit>{t('auth.verify.submit')}</Submit>
    </form>
  );
}

export function ForgotForm() {
  const { t } = useUI();
  const [state, action] = useActionState(forgotAction, initial);
  if (state.ok) return <div className="stack"><Banner tone="info" title={state.message ?? ''} /><a className="link" href="/login">{t('auth.back')}</a></div>;
  return (
    <form action={action} className="stack" noValidate>
      <TextField label={t('auth.email')} name="email" type="email" autoComplete="email" inputMode="email" required maxLength={254} />
      <Submit>{t('auth.forgot.submit')}</Submit>
      <a className="link small" href="/login">{t('auth.back')}</a>
    </form>
  );
}

export function ResetForm({ token }: { token: string }) {
  const { t } = useUI();
  const [state, action] = useActionState(resetAction, initial);
  if (state.ok) return <div className="stack"><Banner tone="success" title={state.message ?? ''} /><a className="link" href="/login">{t('auth.back')}</a></div>;
  const e = state.errors ?? {};
  return (
    <form action={action} className="stack" noValidate>
      {e.form ? <Banner tone="error" title={e.form} /> : null}
      <input type="hidden" name="token" value={token} />
      <PasswordField name="password" autoComplete="new-password" error={e.password} hint={t('auth.password.hint')} />
      <Submit>{t('auth.reset.submit')}</Submit>
    </form>
  );
}

/** Last step for a new Google customer: country, terms and an optional partner code (no password needed). */
export function GoogleSignUpForm({ email, invite }: { email: string; invite?: string }) {
  const { t } = useUI();
  const [state, action] = useActionState(googleSignUpAction, initial);
  const e = state.errors ?? {};
  return (
    <form action={action} className="stack" noValidate>
      {e.form ? <Banner tone="error" title={e.form} /> : null}
      <TextField label={t('auth.email')} name="shownEmail" type="email" defaultValue={email} disabled />
      <SelectField label={t('auth.country')} name="country" required defaultValue={state.values?.country ?? 'BD'} error={e.country} options={COUNTRIES.map(([value, label]) => ({ value, label }))} />
      <TextField label={t('auth.partner')} name="partnerCode" autoComplete="off" maxLength={16} defaultValue={state.values?.partnerCode ?? invite} error={e.partnerCode} />
      <label className="check">
        <input type="checkbox" name="terms" required aria-invalid={e.termsAccepted ? true : undefined} />
        <span>{t('auth.terms')}{e.termsAccepted ? <><br /><strong style={{ color: 'var(--sell)' }}>{e.termsAccepted}</strong></> : null}</span>
      </label>
      <LegalLinks t={t} />
      <Submit>{t('auth.signup.submit')}</Submit>
    </form>
  );
}
