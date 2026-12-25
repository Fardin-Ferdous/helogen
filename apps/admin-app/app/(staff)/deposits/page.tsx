import type { Metadata } from 'next';
import { Card, StatusPill, TextField, SelectField, type Tone } from '@helogen/ui';
import { can } from '@helogen/staff';
import { staffDeposits, type StaffDepositRow } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames, money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { reviewDepositAction } from '../../payment-actions';

export const metadata: Metadata = { title: 'Deposits' };
const TONE: Record<string, Tone> = { confirmed: 'success', pending: 'pending', created: 'neutral', failed: 'error', cancelled: 'neutral' };
const one = (v: string | string[] | undefined, max = 60) => (typeof v === 'string' ? v.slice(0, max) : '');
const when = (d: Date) => d.toISOString().slice(0, 16).replace('T', ' ');

function stateOf(d: StaffDepositRow): { label: string; tone: Tone } {
  if (d.manual?.status === 'submitted' && d.status === 'pending') return { label: 'Check payment', tone: 'info' };
  if (d.manual?.status === 'waiting' && d.status === 'pending') return { label: 'Customer has not paid yet', tone: 'neutral' };
  return { label: d.status, tone: TONE[d.status] ?? 'neutral' };
}

// Every deposit, newest first, with filters. Manual bank / e-wallet deposits are approved or rejected here after
// checking the company statement; MetaMask deposits are checked on the chain automatically (no manual approval).
export default async function Deposits({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('deposits.view');
  const s = (await services())!;
  const q = await searchParams;
  const f = { status: one(q.status, 12), method: one(q.method, 40), customer: one(q.customer, 254), from: one(q.from, 10), to: one(q.to, 10) };
  const [rows, providers, names] = await Promise.all([staffDeposits(s.query, { ...f, limit: 200 }), s.payments.providers(), staffNames(s)]);
  const review = can(staff, 'deposits.review');
  const waiting = rows.filter((d) => d.manual?.status === 'submitted' && d.status === 'pending').length;
  const total = rows.filter((d) => d.status === 'confirmed').reduce((m, d) => { m.set(d.currency, (m.get(d.currency) ?? 0n) + d.amountMinor); return m; }, new Map<string, bigint>());
  const methodName = (d: StaffDepositRow) => d.manual?.providerName || (d.provider === 'onchain' ? d.method.replace(/^oc_/, '').replace('_', ' ').toUpperCase() + ' · MetaMask' : d.method);
  return (
    <>
      <h1>Deposits</h1>
      <p className="small">Approve a bank or e-wallet deposit only after you see the money on the company statement with the same pay code. Above 1,000.00 an admin must approve.</p>
      <Card title="Filter">
        <form method="get" className="grid-2">
          <SelectField label="Status" name="status" defaultValue={f.status} options={[{ value: '', label: 'All' }, { value: 'review', label: 'Waiting for approval' }, { value: 'pending', label: 'Pending' }, { value: 'confirmed', label: 'Confirmed' }, { value: 'failed', label: 'Failed / rejected' }, { value: 'cancelled', label: 'Cancelled' }]} />
          <SelectField label="Method" name="method" defaultValue={f.method} options={[{ value: '', label: 'All' }, { value: 'manual', label: 'All bank / e-wallet' }, { value: 'onchain', label: 'All MetaMask' }, ...providers.map((p) => ({ value: p.code, label: p.name }))]} />
          <TextField label="Customer (email or id)" name="customer" defaultValue={f.customer} maxLength={254} />
          <TextField label="From (YYYY-MM-DD)" name="from" defaultValue={f.from} maxLength={10} />
          <TextField label="To (YYYY-MM-DD)" name="to" defaultValue={f.to} maxLength={10} />
          <div className="row form-actions"><button type="submit" className="h-btn h-btn--primary h-btn--md">Show</button> <a className="h-btn h-btn--ghost h-btn--md" href="/deposits">Clear</a></div>
        </form>
      </Card>
      <div className="grid-2">
        <Card title="Waiting for approval"><p className="big">{waiting}</p><a href="/deposits?status=review">Show only these →</a></Card>
        <Card title="Confirmed in this list">{total.size ? [...total].map(([c, m]) => <p key={c} className="big num">{money(m, c)}</p>) : <p className="small">None.</p>}</Card>
      </div>
      <Card title={`Deposits (${rows.length}${rows.length === 200 ? '+, newest 200' : ''})`}>
        {!rows.length ? <p className="small">No deposits match.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead><tr><th>When (UTC)</th><th>Customer</th><th>Amount</th><th>Method</th><th>Payment details</th><th>Status</th><th /></tr></thead>
              <tbody>{rows.map((d) => {
                const st = stateOf(d);
                const open = d.manual?.status === 'submitted' && d.status === 'pending';
                return (
                  <tr key={d.id}>
                    <td className="small nowrap">{when(d.createdAt)}</td>
                    <td><a href={`/customers/${d.userId}`}>{d.email}</a></td>
                    <td className="num">{money(d.amountMinor, d.currency)}</td>
                    <td className="small">{methodName(d)}</td>
                    <td className="small">
                      {d.manual ? <>Pay code <strong className="num">{d.manual.payCode}</strong>{d.manual.payerReference ? <><br />Customer&apos;s transaction id: <span className="num">{d.manual.payerReference}</span></> : null}
                        {d.manual.approvers.length ? <><br />Approved by {d.manual.approvers.map((a) => names.get(a) ?? '—').join(', ')} ({d.manual.approvers.length}/{d.manual.approvalsNeeded})</> : null}</> : null}
                      {d.failureReason ? <><br />{d.failureReason}</> : null}
                    </td>
                    <td><StatusPill tone={st.tone}>{st.label}</StatusPill></td>
                    <td className="stack">
                      {open && review ? (
                        d.manual!.approvers.includes(staff.id) ? <span className="small">You approved. An admin must approve too.</span> : (
                          <ActionForm action={reviewDepositAction} className="stack">
                            <input type="hidden" name="id" value={d.id} />
                            <TextField label="Note (needed to reject)" name="note" maxLength={500} />
                            <div className="row"><Submit name="vote" value="approve">Approve</Submit> <Submit name="vote" value="reject" variant="secondary">Reject</Submit></div>
                          </ActionForm>
                        )
                      ) : null}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
