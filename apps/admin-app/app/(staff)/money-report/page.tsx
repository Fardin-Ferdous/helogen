import type { Metadata } from 'next';
import { Card, TextField, SelectField } from '@helogen/ui';
import { cleanMoneyFilter, moneyReport, fillDays, amountText, DEPOSIT_STATUSES, WITHDRAWAL_STATUSES, MONEY_PAGE_ROWS, MONEY_EXPORT_ROWS, MAX_DAYS } from '@helogen/reports';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';
import { Submit } from '../../components/forms';
import { BarChartView } from '../../components/bar-chart';

export const metadata: Metadata = { title: 'Deposits and withdrawals report' };

const when = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace('T', ' ') : '—');

// Deposit and withdrawal report (Step 25): requests made in the chosen UTC days, with summaries and downloads.
// Customers appear by id only. Read only; downloads are logged.
export default async function MoneyReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('reports.view');
  const s = (await services())!;
  const f = cleanMoneyFilter(await searchParams);
  const r = await moneyReport(s.query, f);
  const currencies = [...new Set(r.byDay.map((d) => d.currency))];
  const charts = currencies.map((cur) => {
    const m = new Map(r.byDay.filter((d) => d.currency === cur).map((d) => [d.day, d]));
    return { cur, points: (fillDays(f, (day) => m.get(day), undefined).map(({ day, value }) => ({ label: day.slice(5), value: Number(amountText(value?.amountMinor ?? 0n, cur)), text: `${money(value?.amountMinor ?? 0n, cur)} (${value?.count ?? 0})` }))) };
  });
  const statuses = f.kind === 'deposits' ? DEPOSIT_STATUSES : WITHDRAWAL_STATUSES;
  const qs = (format: string) => `/api/money-report?${new URLSearchParams({ format, kind: f.kind, from: f.from, to: f.to, ...(f.status ? { status: f.status } : {}), ...(f.currency ? { currency: f.currency } : {}), ...(f.method ? { method: f.method } : {}) }).toString()}`;
  return (
    <>
      <h1>Deposits and withdrawals</h1>
      <p className="small">Requests made from {f.from} to {f.to} (UTC). Up to {MAX_DAYS} days. Customers appear by id only. Downloads hold up to {MONEY_EXPORT_ROWS.toLocaleString('en')} rows and are logged.</p>
      <Card title="Filter">
        <form method="get" className="stack">
          <div className="grid-2">
            <SelectField label="Report" name="kind" defaultValue={f.kind} options={[{ value: 'deposits', label: 'Deposits' }, { value: 'withdrawals', label: 'Withdrawals' }]} />
            <SelectField label="Status" name="status" defaultValue={f.status ?? ''} options={[{ value: '', label: 'All' }, ...statuses.map((x) => ({ value: x, label: x }))]} />
            <TextField label="From (YYYY-MM-DD)" name="from" defaultValue={f.from} maxLength={10} />
            <TextField label="To (YYYY-MM-DD)" name="to" defaultValue={f.to} maxLength={10} />
            <TextField label="Currency (optional)" name="currency" defaultValue={f.currency ?? ''} maxLength={3} />
            <TextField label="Method (optional)" name="method" defaultValue={f.method ?? ''} maxLength={32} />
          </div>
          <Submit>Show report</Submit>
        </form>
        <p className="small"><a href={qs('csv')}>Download CSV</a> · <a href={qs('xlsx')}>Download Excel</a></p>
      </Card>
      <Card title={`By status (${r.total} requests)`}>
        {!r.byStatus.length ? <p className="small">Nothing matches.</p> : (
          <table className="tbl">
            <thead><tr><th>Currency</th><th>Status</th><th>Count</th><th>Amount</th>{f.kind === 'withdrawals' ? <th>Fees</th> : null}</tr></thead>
            <tbody>{r.byStatus.map((x) => <tr key={`${x.currency}-${x.status}`}><td>{x.currency}</td><td>{x.status}</td><td>{x.count}</td><td>{money(x.amountMinor, x.currency)}</td>{f.kind === 'withdrawals' ? <td>{money(x.feeMinor, x.currency)}</td> : null}</tr>)}</tbody>
          </table>
        )}
      </Card>
      {charts.map((c) => (
        <Card key={c.cur} title={`${f.kind === 'deposits' ? 'Confirmed' : 'Paid'} per day in ${c.cur}`}>
          <BarChartView points={c.points} label={`${f.kind === 'deposits' ? 'Deposits confirmed' : 'Withdrawals paid'} per day in ${c.cur}, by request day`} />
        </Card>
      ))}
      <Card title={f.kind === 'deposits' ? 'Confirmed by method' : 'Paid by method'}>
        {!r.byMethod.length ? <p className="small">Nothing finished yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Currency</th><th>Method</th><th>Count</th><th>Amount</th></tr></thead>
            <tbody>{r.byMethod.map((x) => <tr key={`${x.currency}-${x.method}`}><td>{x.currency}</td><td>{x.method}</td><td>{x.count}</td><td>{money(x.amountMinor, x.currency)}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
      <Card title={`Requests${r.total > MONEY_PAGE_ROWS ? ` (newest ${MONEY_PAGE_ROWS} of ${r.total})` : ''}`}>
        {!r.rows.length ? <p className="small">Nothing matches.</p> : (
          <table className="tbl">
            <thead><tr><th>Made (UTC)</th><th>Done (UTC)</th><th>Customer</th><th>Status</th><th>Method</th><th>Route</th><th>Amount</th>{f.kind === 'withdrawals' ? <th>Fee</th> : null}</tr></thead>
            <tbody>{r.rows.map((x) => (
              <tr key={x.id}>
                <td>{when(x.createdAt)}</td><td>{when(x.doneAt)}</td><td><a href={`/customers/${x.userId}`}>{x.userId.slice(0, 8)}</a></td><td>{x.status}</td>
                <td>{x.method}</td><td>{x.route ?? '—'}</td><td>{money(x.amountMinor, x.currency)}</td>{f.kind === 'withdrawals' ? <td>{money(x.feeMinor, x.currency)}</td> : null}
              </tr>))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
