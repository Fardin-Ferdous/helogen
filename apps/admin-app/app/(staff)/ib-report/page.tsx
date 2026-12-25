import type { Metadata } from 'next';
import { Card, TextField, SelectField } from '@helogen/ui';
import { cleanIbFilter, ibReport, usd, lotsText, IB_REPORT_MAX_DAYS } from '@helogen/support';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { customerLabels } from '@/lib/queries';
import { Submit } from '../../components/forms';

export const metadata: Metadata = { title: 'IB report' };

// IB report (Step 22): per partner over a date range (UTC, both days included). Income is from the partner's clients'
// real-account deals closed in the range; commission is what was written in the range; held is as of now.
export default async function IbReport({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('partners.manage');
  const s = (await services())!;
  const f = cleanIbFilter(await searchParams);
  const { rows, totals } = await ibReport(s.query, f);
  const who = await customerLabels(s, staff, rows.map((r) => r.partnerId));
  const csv = `/api/ib-report?${new URLSearchParams({ from: f.from, to: f.to, status: f.status }).toString()}`;
  return (
    <>
      <h1>IB report</h1>
      <p className="small">Per partner, {f.from} to {f.to} (UTC). Income is what we earned on their clients&apos; real-account trades. Client cost is every commission level and CPA written for their clients. Held is as of now. Up to {IB_REPORT_MAX_DAYS} days.</p>
      <Card title="Range">
        <form method="get" className="stack">
          <div className="grid-2">
            <TextField label="From (YYYY-MM-DD)" name="from" defaultValue={f.from} maxLength={10} />
            <TextField label="To (YYYY-MM-DD)" name="to" defaultValue={f.to} maxLength={10} />
            <SelectField label="Partners" name="status" defaultValue={f.status} options={[{ value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended' }, { value: 'all', label: 'Active and suspended' }]} />
          </div>
          <Submit>Show report</Submit>
        </form>
        <p className="small"><a href={csv}>Download CSV</a> (logged)</p>
      </Card>
      <Card title={`${totals.partners} partners: income ${usd(totals.incomeMinor)} USD, client cost ${usd(totals.costMinor)} USD, net ${usd(totals.incomeMinor - totals.costMinor)} USD`}>
        {!rows.length ? <p className="small">No partners match.</p> : (
          <table className="tbl">
            <thead><tr><th>Partner</th><th>Clients</th><th>New</th><th>Traders</th><th>Lots</th><th>Income</th><th>Own commission</th><th>Upline share</th><th>CPA</th><th>Held now</th><th>Paid</th><th>Client cost</th><th>Net</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.partnerId}>
                <td>{who.get(r.partnerId) ?? r.partnerId.slice(0, 8)}<br /><span className="small">{r.code ?? '—'} · {r.status}{r.plan ? ` · ${r.plan}` : ''}</span></td>
                <td>{r.clients}</td><td>{r.newClients}</td><td>{r.traders}</td><td>{lotsText(r.centilots)}</td>
                <td>{usd(r.incomeMinor)}</td><td>{usd(r.ownMinor)}</td><td>{usd(r.uplineMinor)}</td><td>{usd(r.cpaMinor)}</td>
                <td>{usd(r.heldMinor)}</td><td>{usd(r.paidMinor)}</td><td>{usd(r.costMinor)}</td><td>{usd(r.incomeMinor - r.costMinor)}</td>
              </tr>))}</tbody>
          </table>
        )}
        <p className="small">Amounts in USD. Clients appear only as counts.</p>
      </Card>
    </>
  );
}
