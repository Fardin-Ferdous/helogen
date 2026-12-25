import type { Metadata } from 'next';
import { Card, StatusPill } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { customerLabels, money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { referralDecisionAction } from '../../support-actions';

export const metadata: Metadata = { title: 'Invite rewards' };
const SIGNAL: Record<string, string> = { same_device: 'same device', same_payment: 'same card / account', same_identity: 'same phone or document', same_network: 'same network (IP)' };
const REASON: Record<string, string> = { ...SIGNAL, limit: 'more than 20 rewards in 30 days', staff: 'blocked by staff', account_closed: 'account closed' };

export default async function Referrals() {
  const { staff } = await requireStaff('referrals.review');
  const s = (await services())!;
  const list = await s.growth.reviewQueue();
  const who = await customerLabels(s, staff, list.flatMap((r) => [r.referrerId, r.referredId]));
  const review = list.filter((r) => r.status === 'review');
  const blocked = list.filter((r) => r.status === 'blocked');
  return (
    <>
      <h1>Invite rewards</h1>
      <p className="small">Same device, same card/account or same identity are blocked automatically. Same network only, or more than 20 rewards in 30 days, comes here. Approved rewards are still held until their 30 days are over. Customers never see which signal matched.</p>
      <Card title={`Waiting for a decision (${review.length})`}>
        {!review.length ? <p className="small">Nothing to decide.</p> : (
          <table className="tbl">
            <thead><tr><th>Inviter</th><th>Invited</th><th>Why here</th><th>Signals</th><th>Reward</th><th>Decide</th></tr></thead>
            <tbody>{review.map((r) => (
              <tr key={r.id}>
                <td><a href={`/customers/${r.referrerId}`}>{who.get(r.referrerId)}</a></td>
                <td><a href={`/customers/${r.referredId}`}>{who.get(r.referredId)}</a></td>
                <td>{REASON[r.reason ?? ''] ?? r.reason}</td>
                <td>{r.signals.map((x) => <StatusPill key={x} tone={x === 'same_network' ? 'pending' : 'error'}>{SIGNAL[x]}</StatusPill>)}</td>
                <td>{r.rewardMinor !== null && r.currency ? money(r.rewardMinor, r.currency) : '—'}</td>
                <td>
                  <ActionForm action={referralDecisionAction} className="row">
                    <input type="hidden" name="id" value={r.id} />
                    {r.signals.every((x) => x === 'same_network') ? <Submit name="do" value="approve">Approve</Submit> : null}
                    <Submit variant="danger" name="do" value="block">Block</Submit>
                  </ActionForm>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title={`Blocked in the last 30 days (${blocked.length})`}>
        {!blocked.length ? <p className="small">None.</p> : (
          <table className="tbl">
            <thead><tr><th>Inviter</th><th>Invited</th><th>Reason</th><th>Kind</th><th>When</th></tr></thead>
            <tbody>{blocked.map((r) => (
              <tr key={r.id}><td><a href={`/customers/${r.referrerId}`}>{who.get(r.referrerId)}</a></td><td><a href={`/customers/${r.referredId}`}>{who.get(r.referredId)}</a></td>
                <td>{REASON[r.reason ?? ''] ?? r.reason}</td><td>{r.kind === 'partner' ? 'partner client' : 'friend'}</td><td className="small nowrap">{r.createdAt.toISOString().slice(0, 10)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
