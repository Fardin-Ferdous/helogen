import type { Metadata } from 'next';
import { Card, StatusPill, Banner } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { customerLabels } from '@/lib/queries';

export const metadata: Metadata = { title: 'Verifications' };

export default async function Verifications({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('kyc.documents');
  const s = (await services())!;
  const done = (await searchParams).done;
  const [pending, recent] = await Promise.all([s.kyc.pendingIdentityChecks(), s.kyc.recentIdentityDecisions()]);
  const who = await customerLabels(s, staff, [...pending, ...recent].map((x) => x.userId));
  return (
    <>
      <h1>Verifications (NID)</h1>
      {done === 'approved' ? <Banner tone="success" title="Approved. The customer is fully verified and can deposit and trade." /> : done === 'rejected' ? <Banner tone="info" title="Rejected. The customer sees your reason and can upload again." /> : null}
      <p className="small">Customers can open accounts before this, but deposits and trading start only after you approve their NID. The name on the card must match the profile name exactly.</p>
      <Card title={`Waiting (${pending.length})`}>
        {!pending.length ? <p className="small">Nothing waiting.</p> : (
          <table className="tbl">
            <thead><tr><th>Customer</th><th>Document</th><th>Sent</th><th /></tr></thead>
            <tbody>{pending.map((x) => (
              <tr key={x.id}><td><a href={`/customers/${x.userId}`}>{who.get(x.userId)}</a></td><td>{x.docType === 'nid' ? 'NID' : x.docType}</td>
                <td className="small nowrap">{x.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</td><td><a href={`/verifications/${x.id}`}>Review →</a></td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title="Recently decided">
        {!recent.length ? <p className="small">None yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Customer</th><th>Result</th><th>Reason</th><th>When</th></tr></thead>
            <tbody>{recent.map((x) => (
              <tr key={x.id}><td><a href={`/customers/${x.userId}`}>{who.get(x.userId)}</a></td>
                <td><StatusPill tone={x.status === 'approved' ? 'success' : 'error'}>{x.status}</StatusPill></td><td className="small">{x.rejectReason ?? '—'}</td>
                <td className="small nowrap">{x.decidedAt?.toISOString().slice(0, 16).replace('T', ' ')} UTC</td></tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
