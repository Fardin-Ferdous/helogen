import type { Metadata } from 'next';
import { Card, Banner, TextField } from '@helogen/ui';
import { brokerIncome, incomeRange, formatVolume } from '@helogen/trading';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';

export const metadata: Metadata = { title: 'Broker income' };

const day = (d: Date) => d.toISOString().slice(0, 10);

// What the house earned on real trades closed in the period: spread (against the market mid), commission and swap,
// and the house's whole trading result, checked against the ledger. Demo trades are not counted. Read only.
export default async function Income({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('reports.view');
  const s = (await services())!;
  const q = await searchParams;
  const { from, to } = incomeRange(q.from, q.to);
  const r = await brokerIncome(s.query, from, to);
  const last = new Date(to.getTime() - 86_400_000);
  const mismatch = r.totals.filter((t) => !t.matches);
  return (
    <>
      <h1>Broker income</h1>
      <p className="small">Real trades closed from {day(from)} to {day(last)} (UTC). Spread is what customers paid against the market mid. The house result also counts customers&apos; wins and losses.</p>
      <Card title="Period">
        <form method="get" className="grid-2">
          <TextField label="From (YYYY-MM-DD)" name="from" defaultValue={day(from)} maxLength={10} />
          <TextField label="To (YYYY-MM-DD)" name="to" defaultValue={day(last)} maxLength={10} />
          <div className="row form-actions"><button type="submit" className="h-btn h-btn--primary h-btn--md">Show</button> <a className="h-btn h-btn--ghost h-btn--md" href="/income">Last 30 days</a></div>
        </form>
      </Card>
      {mismatch.length ? (
        <Banner tone="error" title="The ledger does not match">
          {mismatch.map((t) => <p key={t.currency} className="small">{t.currency}: trades say {money(t.houseResultMinor, t.currency)}, ledger says {money(t.ledgerHouseMinor, t.currency)}. Tell the finance lead.</p>)}
        </Banner>
      ) : null}
      <Card title="Totals">
        {r.totals.length ? (
          <table className="tbl">
            <thead><tr><th>Currency</th><th>Trades</th><th>Lots</th><th>Spread</th><th>Commission</th><th>Swap</th><th>Income</th><th>House result</th><th>Ledger</th></tr></thead>
            <tbody>{r.totals.map((t) => (
              <tr key={t.currency}>
                <td><strong>{t.currency}</strong></td>
                <td className="num">{t.trades}</td>
                <td className="num">{formatVolume(Number(t.volumeCentilots))}</td>
                <td className="num">{money(t.spreadMinor, t.currency)}</td>
                <td className="num">{money(t.commissionMinor, t.currency)}</td>
                <td className="num">{money(t.swapMinor, t.currency)}</td>
                <td className="num"><strong>{money(t.incomeMinor, t.currency)}</strong></td>
                <td className="num">{money(t.houseResultMinor, t.currency)}</td>
                <td className="small">{t.matches ? 'Matches' : 'Does not match'}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No real trades closed in this period.</p>}
      </Card>
      {r.bySymbol.length ? (
        <Card title="By symbol">
          <table className="tbl">
            <thead><tr><th>Symbol</th><th>Trades</th><th>Lots</th><th>Spread</th><th>Commission</th><th>Swap</th><th>Income</th><th>House result</th></tr></thead>
            <tbody>{r.bySymbol.map((l) => (
              <tr key={`${l.currency}${l.symbol}`}>
                <td><strong>{l.symbol}</strong> <span className="small">{l.currency}</span></td>
                <td className="num">{l.trades}</td>
                <td className="num">{formatVolume(Number(l.volumeCentilots))}</td>
                <td className="num">{money(l.spreadMinor, l.currency)}</td>
                <td className="num">{money(l.commissionMinor, l.currency)}</td>
                <td className="num">{money(l.swapMinor, l.currency)}</td>
                <td className="num">{money(l.incomeMinor, l.currency)}</td>
                <td className="num">{money(l.houseResultMinor, l.currency)}</td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
      ) : null}
    </>
  );
}
