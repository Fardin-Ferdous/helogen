'use client';
import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, Banner, useUI } from '@helogen/ui';
import { createCampaignAction, type CampaignState } from './actions';

function Submit({ children, variant }: { children: string; variant?: 'secondary' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="lg" variant={variant} loading={pending}>{children}</Button>;
}

export function NewCampaignForm() {
  const { t } = useUI();
  const [s, action] = useActionState(createCampaignAction, {} as CampaignState);
  return (
    <form action={action} className="stack" noValidate>
      {s.message ? <Banner tone={s.ok ? 'success' : 'error'} title={s.message} /> : null}
      <TextField label={t('mk.name')} name="name" maxLength={60} required />
      <div><Submit>{t('mk.create')}</Submit></div>
    </form>
  );
}

export function ArchiveButton({ label }: { label: string }) {
  return <Submit variant="secondary">{label}</Submit>;
}
