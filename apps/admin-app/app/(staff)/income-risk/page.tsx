import type { Metadata } from 'next';
import { Card, TextField } from '@helogen/ui';
import { cleanRange, incomeRisk, fillDays, amountText, MAX_DAYS } from '@helogen/reports';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';
import { Submit } from '../../components/forms';
import { BarChartView } from '../../components/bar-chart';

export const metadata: Metadata = { title: 'Income and risk' };

const lots = (c: number) => `${c < 0 ? '−' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 ? 2 : 0)} %`;

// Income and risk (Step 24): real accounts only. Income for the chosen UTC days; risk as of now. Read only.
export default async function IncomeRisk({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('reports.view');
  const s = (await services())!;
  const r = cleanRange(await searchParams);
  const k = await incomeRisk(s.query, r);
  const charts = k.lines.filter((l) => l.trades).map((l) => {
    const days = new Map(k.days.filter((d) => d.currency === l.currency).map((d) => [d.day, d]));
    const series = fillDays(r, (day) => days.get(day), undefined);
    const major = (v: bigint) => Number(amountText(v, l.currency));
    return {
      currency: l.currency,
      income: (series.map(({ day, value }) => ({ label: day.slice(5), value: major(value?.tradingIncomeMinor ?? 0n), text: money(value?.tradingIncomeMinor ?? 0n, l.currency) }))),
      house: (series.map(({ day, value }) => ({ label: day.slice(5), value: major(value?.houseResultMinor ?? 0n), text: money(value?.houseResultMinor ?? 0n, l.currency) }))),
    };
  });
  return (
    <>
      <h1>Income and risk</h1>
      <p className="small">Real accounts, {r.from} to {r.to} (UTC). House result is the opposite of the customers&apos; results, which already include what they paid. Net = house result + withdrawal fees − partner cost. Up to {MAX_DAYS} days.</p>
      <Card title="Period">
        <form method="get" className="stack">
          <div className="grid-2">
            <TextField label="From (YYYY-MM-DD)" name="from" defaultValue={r.from} maxLength={10} />
            <TextField label="To (YYYY-MM-DD)" name="to" defaultValue={r.to} maxLength={10} />
          </div>
          <div className="row"><Submit>Show report</Submit> <a className="h-btn h-btn--ghost h-btn--md" href="/income-risk">Last 30 days</a></div>
        </form>
      </Card>
      <Card title="Income">
        {!k.lines.length ? <p className="small">Nothing in this period.</p> : (
          <table className="tbl">
            <thead><tr><th>Currency</th><th>Trades</th><th>Lots</th><th>Spread</th><th>Commission</th><th>Swap</th><th>Trading income</th><th>Customers&apos; result</th><th>House result</th><th>Withdrawal fees</th><th>Partner cost</th><th>Net</th></tr></thead>
            <tbody>{k.lines.map((l) => (
              <tr key={l.currency}>
                <td>{l.currency}</td><td>{l.trades}</td><td>{lots(l.centilots)}</td>
                <td>{money(l.spreadMinor, l.currency)}</td><td>{money(l.commissionMinor, l.currency)}</td><td>{money(l.swapMinor, l.currency)}</td>
                <td>{money(l.tradingIncomeMinor, l.currency)}</td><td>{money(l.customerResultMinor, l.currency)}</td><td>{money(l.houseResultMinor, l.currency)}</td>
                <td>{money(l.withdrawalFeesMinor, l.currency)}</td><td>{money(l.partnerCostMinor, l.currency)}</td><td>{money(l.netMinor, l.currency)}</td>
              </tr>))}</tbody>
          </table>
        )}
      </Card>
      <Card title="Customers who won or lost">
        {!k.lines.some((l) => l.winners || l.losers) ? <p className="small">No closed real trades in this period.</p> : (
          <table className="tbl">
            <thead><tr><th>Currency</th><th>Won</th><th>Won in total</th><th>Lost</th><th>Lost in total</th></tr></thead>
            <tbody>{k.lines.filter((l) => l.winners || l.losers).map((l) => (
              <tr key={l.currency}><td>{l.currency}</td><td>{l.winners}</td><td>{money(l.winnersMinor, l.currency)}</td><td>{l.losers}</td><td>{money(l.losersMinor, l.currency)}</td></tr>))}</tbody>
          </table>
        )}
      </Card>
      {charts.map((c) => (
        <Card key={c.currency} title={`Per day in ${c.currency}`}>
          <p className="small">Trading income (spread, commission, swap)</p>
          <BarChartView points={c.income} label={`Trading income per day in ${c.currency}`} />
          <p className="small">House result (up is profit, down is loss)</p>
          <BarChartView points={c.house} label={`House result per day in ${c.currency}`} tone="result" />
        </Card>
      ))}
      <Card title="By day">
        {!k.days.length ? <p className="small">Nothing in this period.</p> : (
          <table className="tbl">
            <thead><tr><th>Day</th><th>Currency</th><th>Trading income</th><th>House result</th></tr></thead>
            <tbody>{k.days.map((d) => <tr key={`${d.day}-${d.currency}`}><td>{d.day}</td><td>{d.currency}</td><td>{money(d.tradingIncomeMinor, d.currency)}</td><td>{money(d.houseResultMinor, d.currency)}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
      <Card title="Risk right now">
        <p className="small">{k.risk.openTrades} open real trades on {k.risk.openAccounts} B-book accounts, {lots(k.risk.bBookCentilots)} lots. Largest account holds {pct(k.risk.largestShareBp)} of the B-book volume; the five largest hold {pct(k.risk.top5ShareBp)}. Prices and limits are on the Exposure page.</p>
        {!k.risk.symbols.length ? <p className="small">No open real trades.</p> : (
          <table className="tbl">
            <thead><tr><th>Symbol</th><th>Trades</th><th>Customers buy</th><th>Customers sell</th><th>Net (house holds the opposite)</th><th>A-book (at the LP)</th></tr></thead>
            <tbody>{k.risk.symbols.map((x) => <tr key={x.symbol}><td>{x.symbol}</td><td>{x.trades}</td><td>{lots(x.buyCentilots)}</td><td>{lots(x.sellCentilots)}</td><td>{lots(x.netCentilots)}</td><td>{lots(x.aBookCentilots)}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
