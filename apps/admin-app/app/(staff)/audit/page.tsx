import type { Metadata } from 'next';
import { Card, StatusPill } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';

export const metadata: Metadata = { title: 'Audit log' };
// Long details are cut to 160 characters; the ellipsis shows that the cut is on purpose.
const short = (t: string) => (t.length > 160 ? `${t.slice(0, 159)}…` : t);

export default async function Audit({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('audit.view');
  const s = (await services())!;
  const before = Number((await searchParams).before ?? NaN);
  const [rows, check, names] = await Promise.all([s.staff.repo.auditPage(Number.isSafeInteger(before) ? before : null, 100), s.staff.verifyAudit(), staffNames(s)]);
  return (
    <>
      <h1>Audit log</h1>
      <Card>
        {check.brokenAt === null
          ? <StatusPill tone="success">Chain intact: {check.rows} entries, none changed or removed</StatusPill>
          : <StatusPill tone="error">The chain is broken at entry {check.brokenAt}: someone changed history. Report this now.</StatusPill>}
        <p className="small">Latest fingerprint: <code>{check.lastHash ?? '—'}</code> (copy it somewhere safe daily: it also proves nothing was removed from the end).</p>
      </Card>
      <Card>
        <table className="tbl"><thead><tr><th>#</th><th>When (UTC)</th><th>Who</th><th>What</th><th>On</th><th>Details</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}><td>{r.id}</td><td className="small nowrap">{r.at.toISOString().slice(0, 19).replace('T', ' ')}</td><td className="nowrap">{r.actor ? names.get(r.actor) ?? r.actor.slice(0, 8) : 'system'}</td>
              <td>{r.action}</td><td className="small nowrap">{r.target?.slice(0, 12) ?? ''}</td><td className="small json">{short(JSON.stringify(r.details))}</td></tr>
          ))}</tbody></table>
        {rows.length === 100 ? <a href={`/audit?before=${rows[rows.length - 1]!.id}`}>Older →</a> : null}
      </Card>
    </>
  );
}
