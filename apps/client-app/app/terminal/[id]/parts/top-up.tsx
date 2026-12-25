'use client';
// Top Up (balance panel, owner 2026-12-13): moves USD from the customer's Helogen wallet (trader dashboard) into this
// trading account with the same server action as the Transfer page. The server checks the session, that both
// accounts are the customer's own, the amount, the currency and the balance; the ledger moves the money in one
// transaction; the request key (new for each try) makes a double click count once. Nothing here moves money itself.
import { useActionState, useEffect, useState } from 'react';
import { useUI } from '@helogen/ui';
import { transferAction, type MoneyState } from '../../../(app)/money-actions';
import { newKey } from './order-form';

/** Ledger account ids: the wallet and this trading account's ledger account (the server checks both are the customer's). */
export interface TopUpSource { walletId: string; toId: string; walletBalance: string; currency: string }

export function TopUpForm({ source, onDone, onCancel }: { source: TopUpSource; onDone: () => void; onCancel: () => void }) {
  const { t } = useUI();
  const [state, action, busy] = useActionState(transferAction, {} as MoneyState);
  const [key, setKey] = useState(newKey);
  const [amount, setAmount] = useState('');
  useEffect(() => {
    if (state.ok) { setAmount(''); onDone(); }
    if (state.ok !== undefined) setKey(newKey()); // a new key for the next top-up (the server already answered this one)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  return (
    <form action={action} className="tm-topup" noValidate>
      <p className="tm-menu__title">{t('tm.top.title')}</p>
      <p className="tm-muted tm-small">{t('tm.top.from', { balance: `${source.walletBalance} ${source.currency}` })}</p>
      <input type="hidden" name="key" value={key} />
      <input type="hidden" name="fromId" value={source.walletId} />
      <input type="hidden" name="toId" value={source.toId} />
      <label className="tm-field">
        <span>{t('money.amount')}</span>
        <input className="tm-input" name="amount" inputMode="decimal" autoComplete="off" maxLength={15} placeholder="100.00" value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))} aria-invalid={state.ok === false ? true : undefined} />
      </label>
      {state.message ? <p className={state.ok ? 'tm-ok tm-small' : 'tm-err tm-small'} role={state.ok ? 'status' : 'alert'}>{state.message}</p> : null}
      <div className="tm-topup__btns">
        <button type="button" className="tm-btn tm-btn--ghost" onClick={onCancel}>{t('ht.cancel')}</button>
        <button type="submit" className="tm-btn tm-btn--accent" disabled={busy || !amount}>{busy ? t('tm.top.busy') : t('tm.top.submit')}</button>
      </div>
    </form>
  );
}
