import type { Metadata } from 'next';
import { Card, TextField, SelectField, StatusPill } from '@helogen/ui';
import { cleanRange, listRegulatory, REGULATORY_KINDS, REGULATORY_NAMES, DEFAULT_LARGE_THRESHOLD, MAX_DAYS } from '@helogen/reports';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { makeRegulatoryAction } from '../../report-actions';

export const metadata: Metadata = { title: 'Reconciliation and regulator reports' };
const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// Step 27: make reconciliation and regulator reports. Every file is kept exactly as made, with who and when.
export default async function Regulatory() {
  await requireStaff('regulatory.reports');
  const s = (await services())!;
  const r = cleanRange({});
  const list = await listRegulatory(s.query);
  return (
    <>
      <h1>Regulator reports</h1>
      <p className="small">Each report is made from the database now and kept forever as made. Dates are UTC days, up to {MAX_DAYS}. Customers appear by id only.</p>
      <Card title="Make a report">
        <ActionForm action={makeRegulatoryAction}>
          <div className="grid-2">
            <SelectField label="Report" name="kind" defaultValue="reconciliation" options={REGULATORY_KINDS.map((k) => ({ value: k, label: REGULATORY_NAMES[k] }))} />
            <SelectField label="File" name="format" defaultValue="csv" options={[{ value: 'csv', label: 'CSV' }, { value: 'xlsx', label: 'Excel' }]} />
            <TextField label="From (YYYY-MM-DD)" name="from" defaultValue={r.from} maxLength={10} />
            <TextField label="To (YYYY-MM-DD)" name="to" defaultValue={r.to} maxLength={10} />
            <TextField label="Large transaction threshold (in each currency)" name="threshold" defaultValue={DEFAULT_LARGE_THRESHOLD} maxLength={13} />
          </div>
          <p className="small">Reconciliation checks the ledger now. Client funds are as at the end of the To day. Large transactions and the AML summary cover the dates.</p>
          <Submit>Make report</Submit>
        </ActionForm>
      </Card>
      <Card title="Reports made">
        {!list.length ? <p className="small">No reports yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Made</th><th>By</th><th>Report</th><th>Dates</th><th>Rows</th><th>Result</th><th>SHA-256</th><th>File</th></tr></thead>
            <tbody>{list.map((x) => (
              <tr key={x.id}>
                <td>{when(x.createdAt)}</td><td>{x.createdByName ?? x.createdBy.slice(0, 8)}</td><td>{REGULATORY_NAMES[x.kind]}</td><td>{x.from} to {x.to}</td><td>{x.rows}</td>
                <td>{x.kind === 'reconciliation' ? (x.problems ? <StatusPill tone="error">{`${x.problems} problems`}</StatusPill> : <StatusPill tone="success">All checks pass</StatusPill>) : '—'}</td>
                <td><code>{x.sha256.slice(0, 12)}</code></td>
                <td><a href={`/api/regulatory/${x.id}`}>Download</a></td>
              </tr>))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
