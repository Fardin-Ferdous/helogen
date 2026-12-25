'use client';
// Verification forms. The server checks everything again; these only make the steps pleasant.
import { useActionState, useState, type ChangeEvent } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, SelectField, Banner, useUI, type MessageKey } from '@helogen/ui';
import { sendCodeAction, verifyCodeAction, saveProfileAction, submitDocsAction, type KycState } from './actions';

function Submit({ children, variant }: { children: string; variant?: 'primary' | 'secondary' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="lg" variant={variant} loading={pending}>{children}</Button>;
}
const formKey = (s: KycState) => JSON.stringify(s.values ?? {}) + (s.message ?? '');

/* ---------- Phone ---------- */

export function PhoneForms({ current, verified, devNote }: { current: string | null; verified: boolean; devNote: boolean }) {
  const { t } = useUI();
  const [sent, send] = useActionState(sendCodeAction, {} as KycState);
  const [checked, check] = useActionState(verifyCodeAction, {} as KycState);
  const [change, setChange] = useState(false);
  const phone = checked.phone ?? sent.phone;
  if (verified && current && !change && !sent.ok) {
    return (
      <div className="stack">
        <Banner tone="success" title={t('kyc.phone.done', { phone: current })} />
        <div><Button variant="secondary" onClick={() => setChange(true)}>{t('kyc.phone.change')}</Button></div>
      </div>
    );
  }
  if (sent.ok && phone) {
    return (
      <form action={check} className="stack" noValidate key={checked.message ?? 'code'}>
        <Banner tone="info" title={t('kyc.phone.sent', { phone })}>{devNote ? t('kyc.phone.devNote') : null}</Banner>
        <TextField label={t('kyc.phone.code')} name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} numeric required error={checked.message} />
        <div><Submit>{t('kyc.phone.verify')}</Submit></div>
      </form>
    );
  }
  return (
    <form action={send} className="stack" noValidate key={formKey(sent)}>
      <TextField label={t('kyc.phone.number')} name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={20} placeholder="+8801712345678"
        defaultValue={sent.values?.phone ?? current ?? ''} error={sent.message} />
      <div><Submit>{t('kyc.phone.send')}</Submit></div>
    </form>
  );
}

/* ---------- Profile ---------- */

export interface ProfileOptions { countries: { value: string; label: string }[]; economic: Record<string, readonly string[]> }

export function ProfileForm({ initial, options, locked }: { initial: Record<string, string> | null; options: ProfileOptions; locked: boolean }) {
  const { t } = useUI();
  const [s, action] = useActionState(saveProfileAction, {} as KycState);
  const v = s.values ?? initial ?? {};
  const err = (f: string) => s.fields?.[f];
  const choice = (name: string, label: MessageKey, list: readonly string[]) => (
    <SelectField label={t(label)} name={name} defaultValue={v[name] ?? ''} disabled={locked} error={err(name)}
      options={[{ value: '', label: '—' }, ...list.map((o) => ({ value: o, label: t(`kyc.opt.${o}` as MessageKey) }))]} />
  );
  const country = (name: string, label: MessageKey) => (
    <SelectField label={t(label)} name={name} defaultValue={v[name] ?? ''} disabled={locked} error={err(name)} options={[{ value: '', label: '—' }, ...options.countries]} />
  );
  return (
    <form action={action} className="stack" noValidate key={formKey(s)}>
      {locked ? <Banner tone="info" title={t('kyc.profile.locked')} /> : null}
      {s.ok ? <Banner tone="success" title={s.message ?? ''} /> : s.message && !s.fields ? <Banner tone="error" title={s.message} /> : null}
      {s.ok && s.warning === 'experience' ? <Banner tone="pending" title={t('kyc.profile.risk')} /> : null}
      <h2 className="h-card__title">{t('kyc.profile.personal')}</h2>
      <div className="grid-2">
        <TextField label={t('kyc.profile.firstName')} hint={t('kyc.nameHint')} name="firstName" autoComplete="given-name" maxLength={50} defaultValue={v.firstName} disabled={locked} error={err('firstName')} />
        <TextField label={t('kyc.profile.lastName')} name="lastName" autoComplete="family-name" maxLength={50} defaultValue={v.lastName} disabled={locked} error={err('lastName')} />
        <TextField label={t('kyc.profile.dob')} name="dateOfBirth" type="date" autoComplete="bday" defaultValue={v.dateOfBirth} disabled={locked} error={err('dateOfBirth')} />
        {country('nationality', 'kyc.profile.nationality')}
        {country('residence', 'kyc.profile.residence')}
        <TextField label={t('kyc.profile.address')} name="address" autoComplete="street-address" maxLength={120} defaultValue={v.address} disabled={locked} error={err('address')} />
        <TextField label={t('kyc.profile.city')} name="city" autoComplete="address-level2" maxLength={60} defaultValue={v.city} disabled={locked} error={err('city')} />
        <TextField label={t('kyc.profile.postal')} name="postalCode" autoComplete="postal-code" maxLength={12} defaultValue={v.postalCode} disabled={locked} error={err('postalCode')} />
      </div>
      <h2 className="h-card__title">{t('kyc.profile.economic')}</h2>
      <div className="grid-2">
        {choice('employment', 'kyc.profile.employment', options.economic.employment!)}
        {choice('income', 'kyc.profile.income', options.economic.income!)}
        {choice('netWorth', 'kyc.profile.netWorth', options.economic.netWorth!)}
        {choice('sourceOfFunds', 'kyc.profile.source', options.economic.sourceOfFunds!)}
        {choice('experience', 'kyc.profile.experience', options.economic.experience!)}
        {choice('purpose', 'kyc.profile.purpose', options.economic.purpose!)}
      </div>
      {locked ? null : <div><Submit>{t('kyc.profile.save')}</Submit></div>}
    </form>
  );
}

/* ---------- Documents ---------- */

type Uploaded = { id: string; name: string };

function FilePicker({ side, value, onChange }: { side: string; value: Uploaded | null; onChange: (u: Uploaded | null) => void }) {
  const { t } = useUI();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null); setBusy(true); onChange(null);
    try {
      const body = new FormData();
      body.append('side', side);
      body.append('file', file);
      const res = await fetch('/api/kyc/upload', { method: 'POST', body, credentials: 'same-origin' });
      const r = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; document?: { id: string } };
      if (r.ok && r.document) onChange({ id: r.document.id, name: file.name.slice(0, 60) });
      else setError(r.message ?? t('kyc.doc.uploadError'));
    } catch { setError(t('kyc.doc.uploadError')); } finally { setBusy(false); }
  }
  const id = `file-${side}`;
  return (
    <div className="upload">
      <label htmlFor={id} className="upload__label">
        <strong>{t(`kyc.doc.${side}` as MessageKey)}</strong>
        <span className="small">{busy ? t('kyc.doc.uploading') : value ? `✓ ${t('kyc.doc.uploaded')}: ${value.name}` : t('kyc.doc.rules')}</span>
      </label>
      <input id={id} type="file" accept="image/jpeg,image/png,application/pdf" onChange={pick} disabled={busy} className="upload__input" />
      {error ? <p className="h-field__error" role="alert">✕ {error}</p> : null}
    </div>
  );
}

export function DocumentForm({ kind, types }: { kind: 'identity' | 'residence'; types: Record<string, readonly string[]> }) {
  const { t } = useUI();
  const [s, action] = useActionState(submitDocsAction, {} as KycState);
  const names = Object.keys(types);
  const [docType, setDocType] = useState(names[0]!);
  const [files, setFiles] = useState<Record<string, Uploaded | null>>({});
  const sides = types[docType] ?? [];
  if (s.ok) {
    return (
      <div className="stack">
        <Banner tone="success" title={s.message ?? ''} />
        {s.reviewUrl ? <div><a className="h-btn h-btn--secondary h-btn--md" href={s.reviewUrl}>{t('kyc.doc.testReview')}</a></div> : null}
      </div>
    );
  }
  return (
    <form action={action} className="stack" noValidate>
      {s.message ? <Banner tone="error" title={s.message} /> : null}
      <input type="hidden" name="kind" value={kind} />
      <SelectField label={t('kyc.doc.type')} name="docType" value={docType} onChange={(e: ChangeEvent<HTMLSelectElement>) => { setDocType(e.target.value); setFiles({}); }}
        options={names.map((n) => ({ value: n, label: t(`kyc.doc.${n}` as MessageKey) }))} />
      {sides.map((side) => (
        <div key={`${docType}-${side}`}>
          <FilePicker side={side} value={files[side] ?? null} onChange={(u) => setFiles((f) => ({ ...f, [side]: u }))} />
          <input type="hidden" name={`file_${side}`} value={files[side]?.id ?? ''} />
        </div>
      ))}
      <div><Submit>{t('kyc.doc.send')}</Submit></div>
    </form>
  );
}
