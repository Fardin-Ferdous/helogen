'use client';
// Deposit, withdrawal and transfer forms. The server checks everything again.
import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, TextField, SelectField, Banner, CoinOnNetwork, NetworkIcon, useUI } from '@helogen/ui';
import { depositAction, withdrawAction, transferAction, type MoneyState } from './money-actions';

export interface AccountOption { id: string; label: string; currency: string; balance: string }
export interface MethodOption { id: string; name: string; kind: string; asset?: string | null; network?: string | null; currencies: string[]; min: string; max: string; time: string }
export interface RouteOption { route: string; name: string; kind?: string | null; asset?: string | null; network?: string | null; currency: string; available: string | null; needsDestination?: boolean }

const CardIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M3 10h18M7 15h3" /></svg>;
const BankIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9.5 12 4l9 5.5M5 10v7M9.5 10v7M14.5 10v7M19 10v7M3.5 20h17" /></svg>;
const WalletIcon = () => <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v4" /><rect x="4" y="7.5" width="16" height="11.5" rx="2.5" /><path d="M16 13.2h.01" /></svg>;

/** The picture for a payment method: the coin and network logos for crypto, a simple icon for the rest. */
function MethodLogo({ kind, asset, network }: { kind?: string | null; asset?: string | null; network?: string | null }) {
  if (asset) return <span className="choice__logo choice__logo--coin"><CoinOnNetwork coin={asset} network={network} size={32} /></span>;
  return <span className="choice__logo">{kind === 'card' ? <CardIcon /> : kind === 'bank' ? <BankIcon /> : <WalletIcon />}</span>;
}

function Submit({ children }: { children: string }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="lg" loading={pending}>{children}</Button>;
}
const accountLabel = (a: AccountOption) => `${a.label} · ${a.balance} ${a.currency}`;
const formKey = (s: MoneyState) => JSON.stringify(s.values ?? {}) + (s.message ?? '');

export function DepositForm({ accounts, methods, requestKey, selected, chosen }: { accounts: AccountOption[]; methods: MethodOption[]; requestKey: string; selected?: string; chosen?: string | null }) {
  const { t } = useUI();
  const [s, action] = useActionState(depositAction, {} as MoneyState);
  const v = s.values ?? {};
  return (
    <form action={action} className="stack" noValidate key={formKey(s)}>
      {s.message ? <Banner tone="error" title={s.message} /> : null}
      <input type="hidden" name="key" value={requestKey} />
      <fieldset className="choice-grid">
        <legend className="h-card__title">{t('money.method')}</legend>
        {methods.map((m, i) => (
          <label key={m.id} className="choice">
            <input type="radio" name="method" value={m.id} defaultChecked={v.method ? v.method === m.id : chosen && methods.some((x) => x.id === chosen) ? chosen === m.id : i === 0} />
            <MethodLogo kind={m.kind} asset={m.asset} network={m.network} />
            <strong>{m.name}</strong>
            {m.network ? <span className="small choice__net"><NetworkIcon network={m.network} size={14} /> {t('money.network', { network: m.network })}</span> : null}
            <span className="small">{t('money.limits', { min: m.min, max: m.max })} · {m.currencies.join(', ')}</span>
            <span className="small">{t('money.time')}: {m.time}</span>
          </label>
        ))}
      </fieldset>
      <SelectField label={t('dep.to')} name="accountId" defaultValue={v.accountId || selected || accounts[0]?.id} options={accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))} error={s.code === 'account' || s.code === 'currency' ? s.message : undefined} />
      <TextField label={t('money.amount')} name="amount" inputMode="decimal" autoComplete="off" maxLength={15} numeric defaultValue={v.amount} placeholder="100.00" error={s.code === 'amount' ? s.message : undefined} />
      <div><Submit>{t('money.continue')}</Submit></div>
    </form>
  );
}

export function WithdrawForm({ accounts, routes, requestKey, selected }: { accounts: AccountOption[]; routes: RouteOption[]; requestKey: string; selected?: string }) {
  const { t } = useUI();
  const [s, action] = useActionState(withdrawAction, {} as MoneyState);
  const v = s.values ?? {};
  if (s.ok) {
    return (
      <div className="stack">
        <Banner tone="success" title={s.message ?? ''}>{s.code === 'requested' ? t('wd.review') : t(`wd.status.${s.code === 'sent' ? 'sent' : 'approved'}`)}</Banner>
        <div className="row">
          <a className="h-btn h-btn--secondary h-btn--md" href="/history">{t('hist.title')}</a>
          <a className="h-btn h-btn--ghost h-btn--md" href="/withdraw">{t('wd.title')}</a>
        </div>
      </div>
    );
  }
  return (
    <form action={action} className="stack" noValidate key={formKey(s)}>
      {s.message ? <Banner tone="error" title={s.message} /> : null}
      <input type="hidden" name="key" value={requestKey} />
      {v.acceptFee ? <input type="hidden" name="acceptFee" value={v.acceptFee} /> : null}
      <SelectField label={t('wd.from')} name="accountId" defaultValue={v.accountId || selected || accounts[0]?.id} options={accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))} />
      <fieldset className="choice-grid" aria-describedby={s.code === 'route' || s.code === 'route_cap' ? 'wd-route-err' : undefined}>
        <legend className="h-card__title">{t('wd.to')}</legend>
        {routes.map((r, i) => (
          <label key={r.route} className="choice">
            <input type="radio" name="route" value={r.route} defaultChecked={v.route ? v.route === r.route : i === 0} />
            <MethodLogo kind={r.kind} asset={r.asset} network={r.network} />
            <strong>{r.name}</strong>
            <span className="small num">{r.route}</span>
            <span className="small">{r.available ? t('wd.available', { amount: `${r.available} ${r.currency}` }) : r.currency}</span>
          </label>
        ))}
      </fieldset>
      {s.code === 'route' || s.code === 'route_cap' ? <p id="wd-route-err" className="h-field__error" role="alert">{s.message}</p> : null}
      <TextField label={t('money.amount')} name="amount" inputMode="decimal" autoComplete="off" maxLength={15} numeric defaultValue={v.amount} placeholder="100.00"
        error={s.code === 'amount' || s.code === 'insufficient' ? s.message : undefined} hint={t('wd.review')} />
      {routes.some((r) => r.needsDestination) ? (
        <TextField label={t('wd.payTo')} name="destination" autoComplete="off" maxLength={140} defaultValue={v.destination} hint={t('wd.payTo.hint')}
          error={s.code === 'destination' ? s.message : undefined} />
      ) : null}
      <div><Submit>{t('wd.submit')}</Submit></div>
    </form>
  );
}

export function TransferForm({ accounts, requestKey, selected }: { accounts: AccountOption[]; requestKey: string; selected?: string }) {
  const { t } = useUI();
  const [s, action] = useActionState(transferAction, {} as MoneyState);
  const v = s.values ?? {};
  return (
    <form action={action} className="stack" noValidate key={formKey(s)}>
      {s.message ? <Banner tone={s.ok ? 'success' : 'error'} title={s.message} /> : null}
      <input type="hidden" name="key" value={requestKey} />
      <SelectField label={t('tr.from')} name="fromId" defaultValue={v.fromId || selected || accounts[0]?.id} options={accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))} />
      <SelectField label={t('tr.to')} name="toId" defaultValue={v.toId || accounts.find((a) => a.id !== (selected || accounts[0]?.id))?.id || accounts[0]?.id} options={accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))}
        error={s.code === 'same' || s.code === 'currency' ? s.message : undefined} />
      <TextField label={t('money.amount')} name="amount" inputMode="decimal" autoComplete="off" maxLength={15} numeric defaultValue={s.ok ? '' : v.amount} placeholder="100.00"
        error={s.code === 'amount' || s.code === 'insufficient' ? s.message : undefined} />
      <div><Submit>{t('tr.submit')}</Submit></div>
    </form>
  );
}

/** History: the browser's own print dialog (also "Save as PDF"); the page has print styles. */
export function PrintButton() {
  const { t } = useUI();
  return <Button variant="ghost" onClick={() => window.print()}>{t('hist.print')}</Button>;
}
