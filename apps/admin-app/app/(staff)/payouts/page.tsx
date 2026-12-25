import type { Metadata } from 'next';
import { Card, Banner } from '@helogen/ui';
import { payoutOverview, CHANNEL_NAMES } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { retryPayoutAction } from '../../trading-actions';

export const metadata: Metadata = { title: 'Payouts' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const STATUS: Record<string, string> = { queued: 'Waiting to send', sent: 'Sent, waiting for the provider', held: 'Held for staff' };

// How approved withdrawals reach customers (Step 11): one payout each, sent by the payout worker through the
// provider for its channel, then confirmed by the provider. Held ones need a person: try again, or reject the
// withdrawal on the Withdrawals page (the money goes back to the customer).
export default async function Payouts() {
  await requireStaff('withdrawals.approve');
  const s = (await services())!;
  const o = await payoutOverview(s.query);
  const production = process.env.NODE_ENV === 'production';
  const held = o.attention.filter((a) => a.status === 'held').length;
  return (
    <>
      <h1>Payouts</h1>
      <p className="small">Each approved withdrawal becomes one payout. The payout worker sends it and checks the result with the provider.</p>
      {production
        ? <Banner tone="error" title="No payout provider connected">Customers cannot withdraw until a real provider is connected.</Banner>
        : <Banner tone="info" title="Sandbox providers">Practice providers inside the payout worker. No real money moves.</Banner>}
      {held ? <Banner tone="error" title="Payouts need a look">{held} held. Try again, or reject the withdrawal to give the money back.</Banner> : null}
      <Card title="Providers">
        <table className="tbl">
          <thead><tr><th>Channel</th><th>Waiting</th><th>Sent</th><th>Paid</th><th>Failed</th><th>Held</th><th>Cancelled</th><th>Oldest waiting</th></tr></thead>
          <tbody>{o.channels.map((c) => (
            <tr key={c.channel}>
              <td>{CHANNEL_NAMES[c.channel]}</td><td className="num">{c.queued}</td><td className="num">{c.sent}</td><td className="num">{c.completed}</td>
              <td className="num">{c.failed}</td><td className="num">{c.held}</td><td className="num">{c.cancelled}</td><td className="small nowrap">{c.oldestQueued ? when(c.oldestQueued) : '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      </Card>
      <Card title="Need a look">
        {o.attention.length ? (
          <table className="tbl">
            <thead><tr><th>Channel</th><th>Amount</th><th>To</th><th>Status</th><th>Tries</th><th>Reason</th><th>Created</th><th /></tr></thead>
            <tbody>{o.attention.map((a) => (
              <tr key={a.id}>
                <td>{CHANNEL_NAMES[a.channel]}</td><td className="num">{money(a.amountMinor, a.currency)}</td><td className="small">{a.destinationHint ?? 'Card used to deposit'}</td>
                <td>{STATUS[a.status] ?? a.status}</td><td className="num">{a.attempts}</td><td className="small">{a.lastError ?? ''}</td><td className="small nowrap">{when(a.createdAt)}</td>
                <td>{a.status === 'held' ? (
                  <ActionForm action={retryPayoutAction}>
                    <input type="hidden" name="id" value={a.id} />
                    <Submit>Try again</Submit>
                  </ActionForm>
                ) : null}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">Nothing needs a look.</p>}
      </Card>
    </>
  );
}
