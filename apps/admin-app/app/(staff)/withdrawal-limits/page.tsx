import type { Metadata } from 'next';
import { Card, TextField, SelectField } from '@helogen/ui';
import { levelLimits, clientLimits, usdText, LEVEL_NAMES, KYC_LEVELS, type LimitValues } from '@helogen/money';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { requestLevelLimitsAction, requestClientLimitsAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Withdrawal limits' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const field = (v: bigint | null) => (v === null ? '' : `${v / 100n}${v % 100n ? `.${(v % 100n).toString().padStart(2, '0')}` : ''}`);
const count = (v: number | null) => (v === null ? 'Any number' : String(v));

function LimitFields({ v }: { v?: LimitValues }) {
  return (
    <div className="grid-4">
      <TextField label="At once (USD)" name="perTx" defaultValue={v ? field(v.perTxUsdMinor) : ''} maxLength={20} hint="Empty = no limit" />
      <TextField label="In 24 hours (USD)" name="daily" defaultValue={v ? field(v.dailyUsdMinor) : ''} maxLength={20} hint="Empty = no limit" />
      <TextField label="In 30 days (USD)" name="monthly" defaultValue={v ? field(v.monthlyUsdMinor) : ''} maxLength={20} hint="Empty = no limit" />
      <TextField label="Withdrawals in 24 hours" name="count" defaultValue={v?.dailyCount === null || !v ? '' : String(v.dailyCount)} maxLength={6} hint="Empty = any number" />
    </div>
  );
}

// How much customers may withdraw (Step 12). Each verification level has limits; one customer can get their own.
// Every currency counts in USD at fixed rates. The database checks the limits when a withdrawal is written.
// Every change needs an admin's approval.
export default async function WithdrawalLimits({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('payments.settings');
  const s = (await services())!;
  const q = await searchParams;
  const [levels, clients, requests] = await Promise.all([levelLimits(s.query), clientLimits(s.query), s.staff.requests('pending')]);
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && (r.payload.section === 'withdrawal_limits' || r.payload.section === 'client_withdrawal_limits'));
  const mayAsk = staff.roles.some((r) => r === 'admin' || r === 'finance');
  const level = typeof q.level === 'string' ? levels.find((l) => l.level === q.level) : undefined;
  const client = typeof q.customer === 'string' ? clients.find((c) => c.userId === q.customer) : undefined;
  return (
    <>
      <h1>Withdrawal limits</h1>
      <p className="small">Limits count every currency in USD. Rejected and cancelled withdrawals do not count. A day is the last 24 hours.</p>
      <Card title="By verification level">
        <table className="tbl">
          <thead><tr><th>Level</th><th>At once</th><th>In 24 hours</th><th>In 30 days</th><th>Withdrawals a day</th><th>Changed</th><th /></tr></thead>
          <tbody>{levels.map((l) => (
            <tr key={l.level}>
              <td>{LEVEL_NAMES[l.level]}</td><td className="num">{usdText(l.perTxUsdMinor)}</td><td className="num">{usdText(l.dailyUsdMinor)}</td>
              <td className="num">{usdText(l.monthlyUsdMinor)}</td><td className="num">{count(l.dailyCount)}</td><td className="small nowrap">{when(l.updatedAt)}</td>
              <td>{mayAsk ? <a href={`/withdrawal-limits?level=${l.level}`}>Change…</a> : null}</td>
            </tr>
          ))}</tbody>
        </table>
        {waiting.length ? <p className="small">Waiting for approval: {waiting.map((w) => String(w.payload.summary)).join('; ')}</p> : null}
      </Card>
      {mayAsk && level ? (
        <Card title={`Change limits: ${LEVEL_NAMES[level.level]}`}><FocusHere />
          <ActionForm action={requestLevelLimitsAction} key={level.level}>
            <input type="hidden" name="level" value={level.level} />
            <LimitFields v={level} />
            <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
            <Submit>Ask to save limits</Submit>
          </ActionForm>
        </Card>
      ) : null}
      <Card title="Customers with their own limits">
        {clients.length ? (
          <table className="tbl">
            <thead><tr><th>Customer</th><th>At once</th><th>In 24 hours</th><th>In 30 days</th><th>Withdrawals a day</th><th>On</th><th>Note</th><th /></tr></thead>
            <tbody>{clients.map((c) => (
              <tr key={c.userId}>
                <td><a href={`/customers/${c.userId}`}>{c.userId.slice(0, 8)}…</a></td>
                <td className="num">{c.perTxUsdMinor === null ? 'Level' : usdText(c.perTxUsdMinor)}</td><td className="num">{c.dailyUsdMinor === null ? 'Level' : usdText(c.dailyUsdMinor)}</td>
                <td className="num">{c.monthlyUsdMinor === null ? 'Level' : usdText(c.monthlyUsdMinor)}</td><td className="num">{c.dailyCount === null ? 'Level' : String(c.dailyCount)}</td>
                <td>{c.active ? 'Yes' : 'No'}</td><td className="small">{c.note}</td>
                <td>{mayAsk ? <a href={`/withdrawal-limits?customer=${c.userId}`}>Change…</a> : null}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No customer has their own limits. Everyone uses their level&apos;s limits.</p>}
      </Card>
      {mayAsk ? (
        <Card title={client ? `Change limits: customer ${client.userId.slice(0, 8)}…` : 'Give a customer their own limits'}>{client ? <FocusHere /> : null}
          <p className="small">Empty fields use the customer&apos;s level limits.</p>
          <ActionForm action={requestClientLimitsAction} key={client?.userId ?? 'new'} resetOnOk={!client}>
            {client ? <input type="hidden" name="userId" value={client.userId} /> : <TextField label="Customer ID" name="userId" maxLength={40} required />}
            <LimitFields v={client} />
            <div className="grid-2">
              <SelectField label="Own limits" name="active" defaultValue={client ? String(client.active) : 'true'} options={[{ value: 'true', label: 'On' }, { value: 'false', label: 'Off (use level limits)' }]} />
              <TextField label="Note" name="note" defaultValue={client?.note ?? ''} maxLength={200} />
            </div>
            <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
            <Submit>Ask to save limits</Submit>
          </ActionForm>
        </Card>
      ) : null}
      <p className="small">Levels: {KYC_LEVELS.map((l) => LEVEL_NAMES[l]).join(', ')}. Only fully verified customers can withdraw.</p>
    </>
  );
}
