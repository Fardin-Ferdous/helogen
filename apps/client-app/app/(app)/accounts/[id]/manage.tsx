'use client';
// Forms on the account page. The server checks ownership and rules again for every one.
import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, SelectField, Banner, useUI } from '@helogen/ui';
import { renameAction, leverageAction, tradingPasswordAction, demoBalanceAction, archiveAction, reinstateAction, type AccState } from '../actions';

function Submit({ children, variant = 'secondary' }: { children: string; variant?: 'primary' | 'secondary' | 'danger' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" variant={variant} loading={pending}>{children}</Button>;
}
function Result({ s }: { s: AccState }) {
  return s.message ? <Banner tone={s.ok ? 'success' : 'error'} title={s.message} /> : null;
}

export function RenameForm({ id, nickname }: { id: string; nickname: string }) {
  const { t } = useUI();
  const [s, a] = useActionState(renameAction, {} as AccState);
  return (
    <form action={a} className="stack" noValidate key={nickname}>
      <Result s={s} />
      <input type="hidden" name="id" value={id} />
      <TextField label={t('acc.nickname')} name="nickname" defaultValue={nickname} maxLength={40} autoComplete="off" />
      <div><Submit>{t('acc.act.rename')}</Submit></div>
    </form>
  );
}

export function LeverageForm({ id, leverage, options }: { id: string; leverage: number; options: number[] }) {
  const { t } = useUI();
  const [s, a] = useActionState(leverageAction, {} as AccState);
  return (
    <form action={a} className="stack" noValidate key={leverage}>
      <Result s={s} />
      <input type="hidden" name="id" value={id} />
      <SelectField label={t('acc.leverage')} name="leverage" defaultValue={String(leverage)} options={options.map((l) => ({ value: String(l), label: `1:${l}` }))} />
      <div><Submit>{t('acc.act.leverage')}</Submit></div>
    </form>
  );
}

export function TradingPasswordForm({ id }: { id: string }) {
  const { t } = useUI();
  const [s, a] = useActionState(tradingPasswordAction, {} as AccState);
  return (
    <form action={a} className="stack" noValidate key={s.ok ? 'done' : 'form'}>
      <Result s={s} />
      <input type="hidden" name="id" value={id} />
      <TextField label={t('acc.tradingPw')} name="password" type="password" autoComplete="new-password" maxLength={15} required hint={`${t('acc.tradingPwHint')} ${t('acc.tradingPwNote')}`} />
      <div><Submit>{t('acc.act.password')}</Submit></div>
    </form>
  );
}

export function DemoBalanceForm({ id }: { id: string }) {
  const { t } = useUI();
  const [s, a] = useActionState(demoBalanceAction, {} as AccState);
  return (
    <form action={a} className="stack" noValidate>
      <Result s={s} />
      <input type="hidden" name="id" value={id} />
      <TextField label={t('acc.demoAmount')} name="units" inputMode="numeric" defaultValue="10000" maxLength={7} numeric />
      <div><Submit>{t('acc.act.demoBalance')}</Submit></div>
    </form>
  );
}

export function ArchiveForm({ id, archived }: { id: string; archived: boolean }) {
  const { t } = useUI();
  const [s, a] = useActionState(archived ? reinstateAction : archiveAction, {} as AccState);
  return (
    <form action={a} className="stack" noValidate>
      <Result s={s} />
      <input type="hidden" name="id" value={id} />
      {!archived ? <p className="small">{t('acc.act.archiveText')}</p> : null}
      <div><Submit variant={archived ? 'primary' : 'danger'}>{t(archived ? 'acc.act.reinstate' : 'acc.act.archive')}</Submit></div>
    </form>
  );
}
