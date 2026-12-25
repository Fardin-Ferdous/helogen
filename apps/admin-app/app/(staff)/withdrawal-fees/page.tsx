import type { Metadata } from 'next';
import { Card, TextField, SelectField } from '@helogen/ui';
import { feeRules, feeText, FEE_CHANNELS, FEE_CHANNEL_NAMES, FEE_CURRENCIES, type FeeRule } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { requestWithdrawalFeeAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Withdrawal fees' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const amount = (v: bigint, currency: string) => (currency === 'JPY' ? v.toString() : `${v / 100n}.${(v % 100n).toString().padStart(2, '0')}`);

// Withdrawal fees (Step 13): one rule per method and currency, else the currency's "every method" rule, else no fee.
// The fee is part of the amount; the customer sees it and confirms before anything is held. Changes need an admin's approval.
export default async function WithdrawalFees({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('payments.settings');
  const s = (await services())!;
  const q = await searchParams;
  const [rules, requests] = await Promise.all([feeRules(s.query), s.staff.requests('pending')]);
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && r.payload.section === 'withdrawal_fees');
  const mayAsk = staff.roles.some((r) => r === 'admin' || r === 'finance');
  const editing: FeeRule | undefined = typeof q.edit === 'string' ? rules.find((r) => r.scope === q.edit) : undefined;
  return (
    <>
      <h1>Withdrawal fees</h1>
      <p className="small">The fee comes out of the amount. Customers see it and confirm before the money is held. A rejected or cancelled withdrawal pays no fee.</p>
      <Card title="Fees">
        <table className="tbl">
          <thead><tr><th>Method</th><th>Currency</th><th>Fee</th><th>Changed</th><th /></tr></thead>
          <tbody>{rules.map((r) => (
            <tr key={r.scope}>
              <td>{FEE_CHANNEL_NAMES[r.channel]}</td><td>{r.currency}</td><td>{feeText(r)}</td><td className="small nowrap">{when(r.updatedAt)}</td>
              <td>{mayAsk ? <a href={`/withdrawal-fees?edit=${encodeURIComponent(r.scope)}`}>Change…</a> : null}</td>
            </tr>
          ))}</tbody>
        </table>
        {waiting.length ? <p className="small">Waiting for approval: {waiting.map((w) => String(w.payload.summary)).join('; ')}</p> : null}
      </Card>
      {mayAsk ? (
        <Card title={editing ? `Change fee: ${FEE_CHANNEL_NAMES[editing.channel]} in ${editing.currency}` : 'Set a fee'}>{editing ? <FocusHere /> : null}
          <ActionForm action={requestWithdrawalFeeAction} key={editing?.scope ?? 'new'} resetOnOk={!editing}>
            {editing ? (<><input type="hidden" name="channel" value={editing.channel} /><input type="hidden" name="currency" value={editing.currency} /></>) : (
              <div className="grid-2">
                <SelectField label="Method" name="channel" options={FEE_CHANNELS.map((c) => ({ value: c, label: FEE_CHANNEL_NAMES[c] }))} required />
                <SelectField label="Currency" name="currency" options={FEE_CURRENCIES.map((c) => ({ value: c, label: c }))} required />
              </div>
            )}
            <div className="grid-2">
              <TextField label="Fixed fee" name="fixed" defaultValue={editing ? amount(editing.fixedMinor, editing.currency) : '0'} maxLength={20} hint="In the currency above, 0 for none" />
              <TextField label="Percent of the amount" name="percent" defaultValue={editing ? String(editing.percentBp / 100) : '0'} maxLength={10} hint="0 to 10, rounded down to the cent" />
              <TextField label="Most a fee can be" name="max" defaultValue={editing?.maxMinor != null ? amount(editing.maxMinor, editing.currency) : ''} maxLength={20} hint="Empty = no cap" />
            </div>
            <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
            <Submit>Ask to save fee</Submit>
          </ActionForm>
        </Card>
      ) : null}
    </>
  );
}
