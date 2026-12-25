import type { Metadata } from 'next';
import { Card, Banner, StatusPill, TextField } from '@helogen/ui';
import { can } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestAddressAction } from '../../payment-actions';

export const metadata: Metadata = { title: 'Deposit wallet' };
const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// The company's PUBLIC wallet address for MetaMask deposits (USDT / USDC on Ethereum, BNB Chain, Polygon, Arbitrum, Base, OP).
// Changing it needs an admin's approval: a wrong or swapped address would send customers' money somewhere else.
export default async function DepositWallet() {
  const { staff } = await requireStaff('payments.settings');
  const s = (await services())!;
  const [current, requests, names] = await Promise.all([s.payments.depositAddress(), s.staff.requests(null), staffNames(s)]);
  const mine = requests.filter((r) => r.kind === 'payment_settings' && r.payload.action === 'set_address').slice(0, 10);
  const pending = mine.filter((r) => r.status === 'pending');
  return (
    <>
      <h1>Deposit wallet</h1>
      <p className="small">Customers send USDT and USDC with MetaMask to this public address. Never enter a private key or seed phrase anywhere.</p>
      <Card title="Current address" actions={current ? <StatusPill tone="success">Deposits on</StatusPill> : <StatusPill tone="neutral">Not set</StatusPill>}>
        {current ? (
          <div className="stack">
            <code className="break big">{current.address}</code>
            <p className="small">Set {when(current.updatedAt)}. New checkouts use it at once; open ones keep the address they were given.</p>
          </div>
        ) : <p className="small">No address yet, so MetaMask deposits are off for customers.</p>}
      </Card>
      {pending.length ? (
        <Banner tone="info" title={`${pending.length} change waiting for an admin`}>
          {pending.map((r) => <p key={r.id} className="small"><code className="break">{String(r.payload.address)}</code> asked by {names.get(r.requestedBy) ?? '—'}. <a href="/approvals">Approvals →</a></p>)}
        </Banner>
      ) : null}
      {can(staff, 'payments.settings') ? (
        <Card title={current ? 'Change the address' : 'Set the address'}>
          <ActionForm action={requestAddressAction} resetOnOk>
            <TextField label="Public wallet address" name="address" maxLength={42} required hint="Starts with 0x, then 40 letters or digits. Copy it from your wallet, do not type it." />
            <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
            <p className="small">The admin checks the address character by character before approving. Send a small test payment after it changes.</p>
            <Submit>Ask to change</Submit>
          </ActionForm>
        </Card>
      ) : null}
      <Card title="History">
        {!mine.length ? <p className="small">No changes yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Address</th><th>Asked by</th><th>When</th><th>Result</th></tr></thead>
            <tbody>{mine.map((r) => (
              <tr key={r.id}><td><code className="break small">{String(r.payload.address)}</code></td><td className="small">{names.get(r.requestedBy) ?? '—'}</td>
                <td className="small nowrap">{when(r.createdAt)}</td><td><StatusPill tone={r.status === 'executed' ? 'success' : r.status === 'pending' ? 'pending' : 'neutral'}>{r.status}</StatusPill></td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
