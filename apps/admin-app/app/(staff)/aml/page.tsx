import type { Metadata } from 'next';
import { Card, StatusPill, TextField } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { closeCaseAction } from '../../actions';

export const metadata: Metadata = { title: 'AML cases' };

export default async function Aml() {
  await requireStaff('aml.cases');
  const s = (await services())!;
  const cases = await s.kyc.allOpenCases();
  return (
    <>
      <h1>AML cases</h1>
      <p className="small">Blocking cases stop all money movement for the customer until closed. Write what you checked.</p>
      <Card>
        {cases.length === 0 ? <p className="small">No open cases.</p> : (
          <table className="tbl">
            <thead><tr><th>Rule</th><th>Severity</th><th>Customer</th><th>Details</th><th>Opened</th><th>Close</th></tr></thead>
            <tbody>{cases.map((c) => (
              <tr key={c.id}>
                <td>{c.rule}</td><td><StatusPill tone={c.severity === 'block' ? 'error' : 'pending'}>{c.severity}</StatusPill></td>
                <td><a href={`/customers/${c.userId}`}>{c.userId.slice(0, 8)}…</a></td>
                <td className="small json">{JSON.stringify(c.details)}</td><td className="small nowrap">{c.openedAt.toISOString().slice(0, 10)}</td>
                <td><ActionForm action={closeCaseAction} className="inline-form"><input type="hidden" name="id" value={c.id} /><TextField label="What you checked" name="note" maxLength={1000} /><Submit variant="secondary">Close case</Submit></ActionForm></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
