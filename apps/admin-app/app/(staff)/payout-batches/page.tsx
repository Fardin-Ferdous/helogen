import type { Metadata } from 'next';
import { Card, Banner, TextField } from '@helogen/ui';
import { offlineReady, batches, batchPayouts, CHANNEL_NAMES } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { makePayoutBatchAction, markPayoutPaidAction, markPayoutFailedAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Pay by hand' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const money = (v: bigint, c: string) => `${(v / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${(v % 100n).toString().padStart(2, '0')} ${c}`;
const UUID = /^[0-9a-f-]{36}$/i;
const STATUS: Record<string, string> = { sent: 'To pay', completed: 'Paid', failed: 'Failed' };
const ACCEPT = 'application/pdf,image/jpeg,image/png';

// Offline payouts (Step 15): held payouts no provider tried are paid by staff. Make a batch, download its file,
// pay each one at the bank or wallet, then mark each paid (reference + proof) or failed (money goes back).
export default async function PayoutBatches({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('withdrawals.approve');
  const s = (await services())!;
  const q = await searchParams;
  const [ready, list] = await Promise.all([offlineReady(s.query), batches(s.query)]);
  const picked = typeof q.batch === 'string' && UUID.test(q.batch) ? list.find((b) => b.id === q.batch) : undefined;
  const rows = picked ? await batchPayouts(s.query, picked.id) : [];
  return (
    <>
      <h1>Pay by hand</h1>
      <p className="small">For payouts no provider can send. Make a batch, download its file, pay each one, then mark it paid or failed.</p>
      <Card title="Ready to pay">
        {ready.length === 0 ? <p className="small">Nothing to pay by hand.</p> : (
          <table className="tbl">
            <thead><tr><th>Method</th><th>Currency</th><th>Payouts</th><th>Total</th><th>Oldest</th><th /></tr></thead>
            <tbody>{ready.map((g) => (
              <tr key={`${g.channel}:${g.currency}`}>
                <td>{CHANNEL_NAMES[g.channel]}</td><td>{g.currency}</td><td className="num">{g.count}</td><td className="num">{money(g.totalMinor, g.currency)}</td>
                <td className="small nowrap">{when(g.oldest)}</td>
                <td>
                  <ActionForm action={makePayoutBatchAction}>
                    <input type="hidden" name="channel" value={g.channel} /><input type="hidden" name="currency" value={g.currency} />
                    <Submit variant="secondary">Make batch</Submit>
                  </ActionForm>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title="Batches">
        {list.length === 0 ? <p className="small">No batches yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Made</th><th>Method</th><th>Payouts</th><th>Total</th><th>To pay</th><th>Paid</th><th>Failed</th><th>File</th><th /></tr></thead>
            <tbody>{list.map((b) => (
              <tr key={b.id}>
                <td className="small nowrap">{when(b.createdAt)}</td><td>{CHANNEL_NAMES[b.channel]} {b.currency}</td><td className="num">{b.count}</td>
                <td className="num">{money(b.totalMinor, b.currency)}</td><td className="num">{b.open}</td><td className="num">{b.paid}</td><td className="num">{b.failed}</td>
                <td className="small">{b.exportCount ? `Downloaded ${b.exportCount}×` : 'Not downloaded'}</td>
                <td><a href={`/payout-batches?batch=${b.id}`}>{b.status === 'open' ? 'Open…' : 'View…'}</a></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      {picked ? (
        <Card title={`Batch ${picked.id.slice(0, 8)}: ${CHANNEL_NAMES[picked.channel]} ${picked.currency}`}><FocusHere />
          {picked.status === 'open' ? (
            <Banner tone="info" title="Full account details inside">The file shows each customer&apos;s full account. Every download is recorded.</Banner>
          ) : null}
          {picked.open ? <p><a href={`/api/payout-batches/${picked.id}`}>Download batch file (CSV)</a></p> : null}
          <table className="tbl">
            <thead><tr><th>Withdrawal</th><th>Amount</th><th>Pay to</th><th>Status</th><th>Reference</th><th>Proof</th></tr></thead>
            <tbody>{rows.map((p) => (
              <tr key={p.id}>
                <td className="small">{p.withdrawalId.slice(0, 8)}</td><td className="num">{money(p.amountMinor, p.currency)}</td><td className="small">{p.hint ?? '—'}</td>
                <td>{STATUS[p.status] ?? p.status}{p.reason ? <span className="small"> · {p.reason}</span> : null}</td>
                <td className="small">{p.paidReference ?? '—'}</td>
                <td>{p.hasProof ? <a href={`/api/payout-proofs/${p.id}`}>Open</a> : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
          {rows.filter((p) => p.status === 'sent').map((p) => (
            <div key={p.id} className="grid-2">
              <ActionForm action={markPayoutPaidAction} resetOnOk>
                <input type="hidden" name="payoutId" value={p.id} />
                <TextField label={`Paid ${money(p.amountMinor, p.currency)} (${p.withdrawalId.slice(0, 8)}): reference`} name="reference" maxLength={80} required />
                <TextField label="Proof (PDF, JPG or PNG, under 1 MB)" name="proof" type="file" accept={ACCEPT} required />
                <Submit>Mark paid</Submit>
              </ActionForm>
              <ActionForm action={markPayoutFailedAction} resetOnOk>
                <input type="hidden" name="payoutId" value={p.id} />
                <TextField label="Why it failed" name="reason" maxLength={200} required hint="The money goes back to the customer" />
                <Submit variant="danger">Mark failed</Submit>
              </ActionForm>
            </div>
          ))}
          {picked.open > 1 ? (
            <ActionForm action={markPayoutPaidAction} resetOnOk>
              <input type="hidden" name="batchId" value={picked.id} />
              <TextField label={`Paid all ${picked.open} left in one transfer: reference`} name="reference" maxLength={80} required />
              <TextField label="Proof (PDF, JPG or PNG, under 1 MB)" name="proof" type="file" accept={ACCEPT} required />
              <Submit>Mark all paid</Submit>
            </ActionForm>
          ) : null}
        </Card>
      ) : null}
    </>
  );
}
