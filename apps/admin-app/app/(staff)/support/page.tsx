import type { Metadata } from 'next';
import { Card, StatusPill } from '@helogen/ui';
import { can } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { customerLabels, staffNames } from '@/lib/queries';

export const metadata: Metadata = { title: 'Support' };
type Search = Record<string, string | string[] | undefined>;
const FILTERS = { open: 'Open', waiting_support: 'Needs answer', waiting_customer: 'Answered', closed: 'Closed' } as const;

export default async function SupportQueue({ searchParams }: { searchParams: Promise<Search> }) {
  const { staff } = await requireStaff('support.tickets');
  const s = (await services())!;
  const sp = await searchParams;
  const status = (Object.keys(FILTERS) as (keyof typeof FILTERS)[]).find((k) => k === sp.status) ?? 'open';
  const channel = sp.channel === 'chat' || sp.channel === 'ticket' ? sp.channel : undefined;
  const a = { id: staff.id, name: staff.name, canSupport: can(staff, 'support.tickets'), canPin: can(staff, 'support.pin') };
  const [list, counts, names] = await Promise.all([s.support.queue(a, { status, channel, mine: sp.mine === '1' }), s.support.counts(a), staffNames(s)]);
  const who = await customerLabels(s, staff, list.map((x) => x.userId));
  return (
    <>
      <h1>Support</h1>
      <p className="row">
        <StatusPill tone="info">{counts.waiting} need an answer</StatusPill> <StatusPill tone="pending">{counts.chats} open chats</StatusPill> <StatusPill tone="neutral">{counts.unassigned} unassigned</StatusPill>
      </p>
      <p className="filters">
        {(Object.keys(FILTERS) as (keyof typeof FILTERS)[]).map((k) => <a key={k} href={`/support?status=${k}`} aria-current={k === status && !channel && sp.mine !== '1' ? 'page' : undefined}>{FILTERS[k]}</a>)}
        <a href={`/support?status=${status}&channel=chat`} aria-current={channel === 'chat' ? 'page' : undefined}>Chats only</a><a href={`/support?status=${status}&mine=1`} aria-current={sp.mine === '1' ? 'page' : undefined}>Mine</a>
      </p>
      <Card>
        {!list.length ? <p className="small">Nothing here.</p> : (
          <table className="tbl">
            <thead><tr><th>Number</th><th>Kind</th><th>Subject</th><th>Customer</th><th>Status</th><th>Assigned</th><th>Waiting since</th></tr></thead>
            <tbody>{list.map((x) => (
              <tr key={x.id}>
                <td className="nowrap"><a href={`/support/${x.id}`}>{x.ref}</a></td>
                <td>{x.channel === 'chat' ? <StatusPill tone="pending">chat</StatusPill> : x.category}</td>
                <td>{x.subject}</td>
                <td><a href={`/customers/${x.userId}`}>{who.get(x.userId) ?? '—'}</a></td>
                <td>{x.status === 'waiting_support' ? <StatusPill tone="info">needs answer</StatusPill> : x.status === 'waiting_customer' ? 'answered' : 'closed'}</td>
                <td>{x.assignedTo ? names.get(x.assignedTo) ?? '—' : '—'}</td>
                <td className="small nowrap">{x.updatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <p className="small">Messages are stored encrypted. Opening a ticket is recorded in the audit log. Never ask a customer for a password, 2-step code or full card number.</p>
    </>
  );
}
