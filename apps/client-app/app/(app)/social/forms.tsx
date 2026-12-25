'use client';
// Copy-trading forms. The server checks everything again.
import { useActionState, type FormEvent } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, SelectField, Banner, useUI } from '@helogen/ui';
import { startCopyAction, createStrategyAction, type SocialState } from './actions';

function Submit({ children, variant }: { children: string; variant?: 'primary' | 'secondary' | 'danger' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="lg" variant={variant} loading={pending}>{children}</Button>;
}
const formKey = (s: SocialState) => JSON.stringify(s.values ?? {}) + (s.message ?? '');

export function CopyForm({ strategyId, currency, min, feePct, requestKey }: { strategyId: string; currency: string; min: string; feePct: number; requestKey: string }) {
  const { t } = useUI();
  const [s, action] = useActionState(startCopyAction, {} as SocialState);
  const v = s.values ?? {};
  return (
    <form action={action} className="stack" noValidate key={formKey(s)}>
      {s.message ? <Banner tone="error" title={s.message} /> : null}
      <input type="hidden" name="strategyId" value={strategyId} />
      <input type="hidden" name="key" value={requestKey} />
      <TextField label={t('soc.amount', { currency })} hint={t('soc.minHint', { min, currency })} name="amount" inputMode="decimal" autoComplete="off" maxLength={15} numeric defaultValue={v.amount} placeholder={min}
        error={['invalid', 'below_min', 'insufficient'].includes(s.code ?? '') ? s.message : undefined} />
      <TextField label={t('soc.stopLoss', { currency })} hint={t('soc.stopLossHint')} name="stopLoss" inputMode="decimal" autoComplete="off" maxLength={15} numeric defaultValue={v.stopLoss}
        error={s.code === 'stop_loss' ? s.message : undefined} />
      <p className="small">{t('soc.feeNote', { pct: feePct })}</p>
      <div><Submit>{t('soc.start')}</Submit></div>
    </form>
  );
}

export function StopForm({ id, action }: { id: string; action: (fd: FormData) => Promise<void> }) {
  const { t } = useUI();
  return (
    <form action={action} onSubmit={(e: FormEvent<HTMLFormElement>) => { if (!window.confirm(t('soc.stopConfirm'))) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      <Submit variant="secondary">{t('soc.stop')}</Submit>
    </form>
  );
}

export function CreateStrategyForm({ accounts }: { accounts: { id: string; label: string }[] }) {
  const { t } = useUI();
  const [s, action] = useActionState(createStrategyAction, {} as SocialState);
  const v = s.values ?? {};
  if (!accounts.length) return <Banner tone="info" title={t('soc.needReal')}><a className="link" href="/accounts/new">{t('tr.open')}</a></Banner>;
  return (
    <form action={action} className="stack" noValidate key={formKey(s)}>
      {s.message ? <Banner tone="error" title={s.message} /> : null}
      <SelectField label={t('soc.account')} name="accountId" defaultValue={v.accountId || accounts[0]?.id} options={accounts.map((a) => ({ value: a.id, label: a.label }))} />
      <TextField label={t('soc.name')} hint={t('soc.nameHint')} name="name" maxLength={40} defaultValue={v.name} error={s.code === 'name_taken' || s.code === 'invalid' ? s.message : undefined} />
      <TextField label={t('soc.description')} name="description" maxLength={300} defaultValue={v.description} />
      <div className="grid-2">
        <TextField label={t('soc.commission')} hint={t('soc.commissionHint')} name="commission" inputMode="numeric" maxLength={2} numeric defaultValue={v.commission ?? '20'} />
        <TextField label={t('soc.minInvestment')} name="minInvestment" inputMode="decimal" maxLength={12} numeric defaultValue={v.minInvestment ?? '50'} />
      </div>
      <div><Submit>{t('soc.create')}</Submit></div>
    </form>
  );
}
