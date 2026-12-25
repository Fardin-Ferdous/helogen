import type { Metadata } from 'next';
import { Card, TextField, SelectField } from '@helogen/ui';
import { cleanFilter, filterParams, withdrawalHistory, W_STATUSES, W_STATUS_NAMES, CHANNEL_NAMES, CSV_MAX, type PayoutChannel } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';
import { Submit } from '../../components/forms';

export const metadata: Metadata = { title: 'Withdrawal history' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')}`;
const CHANNELS = [{ value: '', label: 'Any' }, ...(['bank', 'card', 'bkash', 'nagad', 'crypto'] as PayoutChannel[]).map((c) => ({ value: c, label: CHANNEL_NAMES[c] })), { value: 'none', label: 'Paid by the payment provider' }];

// Withdrawals history (Step 16): every withdrawal, newest first. Search by withdrawal id (or its first 8), customer id,
// customer email, or provider / bank reference; filter by status, method, currency, date and amount; CSV of the filter.
export default async function WithdrawalHistory({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('withdrawals.approve');
  const s = (await services())!;
  const f = cleanFilter(await searchParams);
  const h = await withdrawalHistory(s.query, f);
  const v = (k: string) => new URLSearchParams(filterParams(f)).get(k) ?? '';
  return (
    <>
      <h1>Withdrawal history</h1>
      <p className="small">Every withdrawal, newest first. Times are UTC. The download holds the whole filter, at most {CSV_MAX.toLocaleString('en-US')} rows.</p>
      <Card title="Find">
        <form method="get" className="stack">
          <div className="grid-2">
            <TextField label="Search" name="q" defaultValue={v('q')} maxLength={120} hint="Withdrawal id (or first 8), customer id, email, or reference" />
            <SelectField label="Status" name="status" defaultValue={v('status')} options={[{ value: '', label: 'Any' }, ...W_STATUSES.map((x) => ({ value: x, label: W_STATUS_NAMES[x] }))]} />
            <SelectField label="Payout method" name="channel" defaultValue={v('channel')} options={CHANNELS} />
            <TextField label="Currency" name="currency" defaultValue={v('currency')} maxLength={3} hint="Like USD" />
            <TextField label="From" name="from" type="date" defaultValue={v('from')} />
            <TextField label="To" name="to" type="date" defaultValue={v('to')} />
            <TextField label="Amount from" name="min" defaultValue={v('min')} maxLength={16} />
            <TextField label="Amount to" name="max" defaultValue={v('max')} maxLength={16} />
          </div>
          <div className="row"><Submit>Show withdrawals</Submit> <a href={`/api/withdrawal-history?${filterParams(f)}`}>Download CSV</a> <a href="/withdrawal-history">Clear</a></div>
        </form>
      </Card>
      <Card title="Totals">
        {h.totals.length === 0 ? <p className="small">No withdrawals match.</p> : (
          <p>{h.totals.map((t) => `${t.count} × ${money(t.amountMinor, t.currency)} (fees ${money(t.feeMinor, t.currency)})`).join(' · ')}</p>
        )}
      </Card>
      <Card title="Withdrawals">
        {h.rows.length === 0 ? <p className="small">Nothing on this page.</p> : (
          <table className="tbl">
            <thead><tr><th>Asked</th><th>Withdrawal</th><th>Customer</th><th>Amount</th><th>To</th><th>Status</th><th>Reference</th></tr></thead>
            <tbody>{h.rows.map((r) => (
              <tr key={r.id}>
                <td className="small nowrap">{when(r.createdAt)}</td>
                <td className="small">{r.id.slice(0, 8)}</td>
                <td><a href={`/customers/${r.userId}`}>{r.userId.slice(0, 8)}…</a></td>
                <td className="num">{money(r.amountMinor, r.currency)}{r.feeMinor ? <span className="small"> (fee {money(r.feeMinor, r.currency)})</span> : null}</td>
                <td className="small">{r.channel ? CHANNEL_NAMES[r.channel as PayoutChannel] : r.route}{r.hint ? ` · ${r.hint}` : ''}</td>
                <td>{W_STATUS_NAMES[r.status]}{r.status === 'requested' ? <span className="small"> {r.approvals}/{r.needed}</span> : null}{r.rejectReason ? <span className="small"> · {r.rejectReason}</span> : null}</td>
                <td className="small">{r.paidReference ?? r.providerRef ?? '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        {h.next ? <p><a href={`/withdrawal-history?${filterParams(f, { before: h.next })}`}>Older →</a></p> : null}
      </Card>
    </>
  );
}
