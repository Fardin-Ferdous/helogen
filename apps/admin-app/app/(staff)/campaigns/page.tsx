import type { Metadata } from 'next';
import { Card, StatusPill } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { customerLabels } from '@/lib/queries';

export const metadata: Metadata = { title: 'Campaigns' };

// Partner campaigns (Step 21): every tracking link with its numbers. Visitors are counted per day by a keyed hash of
// the IP address; no IP address is stored. Read only: partners make and archive their own links.
export default async function Campaigns() {
  const { staff } = await requireStaff('partners.manage');
  const s = (await services())!;
  const list = await s.marketing.allCampaigns();
  const who = await customerLabels(s, staff, [...new Set(list.map((c) => c.partnerId))]);
  const total = list.reduce((t, c) => ({ clicks: t.clicks + c.clicks, signups: t.signups + c.signups, depositors: t.depositors + c.depositors }), { clicks: 0, signups: 0, depositors: 0 });
  return (
    <>
      <h1>Campaigns</h1>
      <p className="small">Partners&apos; tracking links (newest first, at most 500). A sign-up counts when a new customer joins within the hour after a click with that partner&apos;s code. No IP address is stored.</p>
      <Card title={`All links: ${total.clicks} clicks, ${total.signups} sign-ups, ${total.depositors} deposited`}>
        {!list.length ? <p className="small">No campaigns yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Partner</th><th>Name</th><th>Link code</th><th>Clicks</th><th>Visitors</th><th>Sign-ups</th><th>Deposited</th><th>Status</th><th>Made</th></tr></thead>
            <tbody>{list.map((c) => (
              <tr key={c.id}>
                <td>{who.get(c.partnerId) ?? c.partnerId.slice(0, 8)}</td>
                <td>{c.name}</td>
                <td className="mono">{c.code}</td>
                <td>{c.clicks}</td>
                <td>{c.visitors}</td>
                <td>{c.signups}</td>
                <td>{c.depositors}</td>
                <td><StatusPill tone={c.status === 'active' ? 'success' : 'neutral'}>{c.status}</StatusPill></td>
                <td className="small nowrap">{c.createdAt.toISOString().slice(0, 10)}</td>
              </tr>))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
