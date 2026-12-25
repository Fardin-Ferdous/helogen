import type { Metadata } from 'next';
import { Card } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

export const metadata: Metadata = { title: 'Data exports' };

export default async function Exports() {
  const { staff } = await requireStaff('exports.request');
  const s = (await services())!;
  const list = await s.staff.repo.exportsFor(staff.id);
  const now = Date.now();
  return (
    <>
      <h1>Your data exports</h1>
      <p className="small">Ask from a customer&apos;s page. After an admin approves, you can download it once within 30 minutes.</p>
      <Card>
        {!list.length ? <p className="small">No exports yet. Ask for one from a customer&apos;s page.</p> : (
        <table className="tbl"><thead><tr><th>Customer</th><th>Until</th><th /></tr></thead>
          <tbody>{list.map((e) => (
            <tr key={e.id}><td>{e.customerId.slice(0, 8)}…</td><td className="small nowrap">{e.expiresAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</td>
              <td>{e.downloadedAt ? 'Downloaded' : e.expiresAt.getTime() < now ? 'Expired' : <a href={`/api/exports/${e.id}`}>Download (once)</a>}</td></tr>
          ))}</tbody></table>
        )}
      </Card>
    </>
  );
}
