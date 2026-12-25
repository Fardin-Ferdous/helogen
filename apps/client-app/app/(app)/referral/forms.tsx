'use client';
import { useActionState, useState, type FocusEvent } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, Banner, useUI } from '@helogen/ui';
import { applyPartnerAction, type ApplyState } from './actions';

function Submit({ children }: { children: string }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="lg" loading={pending}>{children}</Button>;
}

export function CopyLink({ link }: { link: string }) {
  const { t } = useUI();
  const [done, setDone] = useState(false);
  return (
    <div className="row">
      <input className="h-input" readOnly value={link} aria-label={t('ref.link')} onFocus={(e: FocusEvent<HTMLInputElement>) => e.currentTarget.select()} style={{ flex: 1, minInlineSize: 0 }} />
      <Button type="button" variant="secondary" size="lg" onClick={async () => { try { await navigator.clipboard.writeText(link); setDone(true); } catch { setDone(false); } }}>{done ? t('ref.copied') : t('ref.copy')}</Button>
    </div>
  );
}

export function ApplyForm() {
  const { t } = useUI();
  const [s, action] = useActionState(applyPartnerAction, {} as ApplyState);
  if (s.ok) return <Banner tone="success" title={s.message ?? ''} />;
  const v = s.values ?? {};
  return (
    <form action={action} className="stack" noValidate key={JSON.stringify(v)}>
      {s.message ? <Banner tone="error" title={s.message} /> : null}
      <TextField label={t('ref.website')} name="website" maxLength={200} defaultValue={v.website} hint={t('ref.websiteHint')} />
      <label className="h-field">
        <span className="h-field__label">{t('ref.plan')}</span>
        <textarea className="h-input h-textarea" name="plan" rows={4} maxLength={600} defaultValue={v.plan} aria-label={t('ref.plan')} />
      </label>
      <div><Submit>{t('ref.apply')}</Submit></div>
    </form>
  );
}
