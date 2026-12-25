import type { Metadata } from 'next';
import { Card, TextField } from '@helogen/ui';
import { cleanRange, kpis, change, share, fillDays, MAX_DAYS } from '@helogen/reports';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';
import { Submit } from '../../components/forms';
import { BarChartView } from '../../components/bar-chart';

export const metadata: Metadata = { title: 'KPIs' };

const pct = (v: number | null) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v} %`);
const lots = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;

// Business KPIs (Step 23): counts for the chosen UTC days and the same number of days before. Read only.
export default async function Kpis({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('reports.view');
  const s = (await services())!;
  const r = cleanRange(await searchParams);
  const k = await kpis(s.query, r);
  const c = k.current, b = k.before;
  const byDay = new Map(k.daily.map((d) => [d.day, d]));
  const days = fillDays(r, (day) => byDay.get(day), undefined);
  const signupPoints = days.map(({ day, value }) => ({ label: day.slice(5), value: value?.signups ?? 0, text: `${value?.signups ?? 0} sign-ups` }));
  const ftdPoints = days.map(({ day, value }) => ({ label: day.slice(5), value: value?.firstDepositors ?? 0, text: `${value?.firstDepositors ?? 0} first deposits` }));
  const rows: [string, string, string, string][] = [
    ['Sign-ups', String(c.signups), String(b.signups), pct(change(c.signups, b.signups))],
    ['Email confirmed (of those sign-ups)', `${c.emailConfirmed} (${share(c.emailConfirmed, c.signups) ?? '—'} %)`, String(b.emailConfirmed), pct(change(c.emailConfirmed, b.emailConfirmed))],
    ['Identity approved (first time)', String(c.idApproved), String(b.idApproved), pct(change(c.idApproved, b.idApproved))],
    ['First-time depositors', String(c.firstDepositors), String(b.firstDepositors), pct(change(c.firstDepositors, b.firstDepositors))],
    ['Active traders (real accounts)', String(c.activeTraders), String(b.activeTraders), pct(change(c.activeTraders, b.activeTraders))],
    ['Real trades closed', String(c.realTrades), String(b.realTrades), pct(change(c.realTrades, b.realTrades))],
    ['Real lots traded', lots(c.realCentilots), lots(b.realCentilots), pct(change(c.realCentilots, b.realCentilots))],
    ['Broker income (USD)', money(c.brokerIncomeUsdMinor, 'USD'), money(b.brokerIncomeUsdMinor, 'USD'), pct(change(c.brokerIncomeUsdMinor, b.brokerIncomeUsdMinor))],
    ['Partner cost (USD)', money(c.partnerCostUsdMinor, 'USD'), money(b.partnerCostUsdMinor, 'USD'), pct(change(c.partnerCostUsdMinor, b.partnerCostUsdMinor))],
  ];
  return (
    <>
      <h1>KPIs</h1>
      <p className="small">{r.from} to {r.to} (UTC, {r.days} days), compared with {k.previous.from} to {k.previous.to}. Up to {MAX_DAYS} days. Counts only; no customer is named.</p>
      <Card title="Period">
        <form method="get" className="stack">
          <div className="grid-2">
            <TextField label="From (YYYY-MM-DD)" name="from" defaultValue={r.from} maxLength={10} />
            <TextField label="To (YYYY-MM-DD)" name="to" defaultValue={r.to} maxLength={10} />
          </div>
          <div className="row"><Submit>Show KPIs</Submit> <a className="h-btn h-btn--ghost h-btn--md" href="/kpis">Last 30 days</a></div>
        </form>
      </Card>
      <Card title="Customers and trading">
        <table className="tbl">
          <thead><tr><th>Measure</th><th>This period</th><th>Period before</th><th>Change</th></tr></thead>
          <tbody>{rows.map(([name, now, before, ch]) => <tr key={name}><td>{name}</td><td>{now}</td><td>{before}</td><td>{ch}</td></tr>)}</tbody>
        </table>
      </Card>
      <Card title="Per day">
        <p className="small">Sign-ups</p>
        <BarChartView points={signupPoints} integer label="Sign-ups per day" />
        <p className="small">First-time depositors</p>
        <BarChartView points={ftdPoints} integer label="First-time depositors per day" />
      </Card>
      <Card title="Money in and out">
        {!k.money.length ? <p className="small">No deposits or withdrawals yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Currency</th><th>Deposits</th><th>Withdrawals paid</th><th>Net</th><th>Deposits before</th><th>Withdrawals before</th></tr></thead>
            <tbody>{k.money.map((m) => (
              <tr key={m.currency}>
                <td>{m.currency}</td>
                <td>{money(m.depositMinor, m.currency)} ({m.depositCount})</td>
                <td>{money(m.withdrawalMinor, m.currency)} ({m.withdrawalCount})</td>
                <td>{money(m.netMinor, m.currency)}</td>
                <td>{money(m.prevDepositMinor, m.currency)}</td>
                <td>{money(m.prevWithdrawalMinor, m.currency)}</td>
              </tr>))}</tbody>
          </table>
        )}
      </Card>
      <Card title="Right now">
        <table className="tbl">
          <tbody>
            <tr><td>Active customers</td><td>{k.now.customers}</td></tr>
            <tr><td>Open real trades</td><td>{k.now.openRealTrades}</td></tr>
            <tr><td>Withdrawals waiting</td><td>{k.now.waitingWithdrawals.length ? k.now.waitingWithdrawals.map((w) => `${money(w.amountMinor, w.currency)} (${w.count})`).join(', ') : 'None'}</td></tr>
          </tbody>
        </table>
      </Card>
    </>
  );
}
