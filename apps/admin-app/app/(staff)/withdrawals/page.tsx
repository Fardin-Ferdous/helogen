import type { Metadata } from 'next';
import { Card, TextField } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { pendingWithdrawals, staffNames, money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { approveWithdrawalAction, rejectWithdrawalAction } from '../../actions';

export const metadata: Metadata = { title: 'Withdrawals' };

export default async function Withdrawals() {
  const { staff } = await requireStaff('withdrawals.approve');
  const s = (await services())!;
  const [list, names] = await Promise.all([pendingWithdrawals(s), staffNames(s)]);
  return (
    <>
      <h1>Withdrawals to approve</h1>
      <p className="small">Large or risky withdrawals need an admin&apos;s approval. The customer&apos;s money is already held.</p>
      <Card>
        {list.length === 0 ? <p className="small">Nothing waiting.</p> : (
          <table className="tbl">
            <thead><tr><th>Customer</th><th>Amount</th><th>To</th><th>Approvals</th><th>Asked</th><th /></tr></thead>
            <tbody>
              {list.map((w) => (
                <tr key={w.id}>
                  <td><a href={`/customers/${w.userId}`}>{w.userId.slice(0, 8)}…</a></td>
                  <td className="num">{money(w.amountMinor, w.currency)}{w.feeMinor ? <span className="small"> (fee {money(w.feeMinor, w.currency)})</span> : null}</td>
                  <td>{w.route}{w.hint ? <span className="small"> ({w.hint})</span> : null}</td>
                  <td>{w.approvers.length}/{w.needed} {w.approvers.length ? <span className="small">({w.approvers.map((a) => names.get(a) ?? '—').join(', ')})</span> : null}</td>
                  <td className="small nowrap">{w.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</td>
                  <td className="stack">
                    {w.approvers.includes(staff.id) ? <span className="small">You approved — waiting for an admin</span> : (
                      <ActionForm action={approveWithdrawalAction} className="inline-form"><input type="hidden" name="id" value={w.id} /><Submit>Approve</Submit></ActionForm>
                    )}
                    <ActionForm action={rejectWithdrawalAction} className="inline-form">
                      <input type="hidden" name="id" value={w.id} />
                      <TextField label="Reason to reject" name="reason" maxLength={500} />
                      <Submit variant="secondary">Reject</Submit>
                    </ActionForm>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
