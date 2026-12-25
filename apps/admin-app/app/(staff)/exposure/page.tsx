import type { Metadata } from 'next';
import { Card, Banner } from '@helogen/ui';
import { exposure, formatVolume } from '@helogen/trading';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';

export const metadata: Metadata = { title: 'Exposure' };

const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 ? 2 : 0)}%`;
const lots = (c: number) => `${c < 0 ? '−' : ''}${formatVolume(Math.abs(c))}`;

// The house's risk per symbol on REAL trades: Helogen is the other side of every customer trade, so the house is
// short what customers are long and wins what they lose. New trades that push the net past the limit are refused.
export default async function Exposure() {
  await requireStaff('positions.view');
  const s = (await services())!;
  const book = await s.desk.trading.deskBook(s.desk.accountFor);
  const limit = s.desk.houseLimitCentilots;
  const lines = exposure(book.rows, limit, 'real');
  const near = lines.filter((l) => l.limitUsedBp >= 8_000);
  return (
    <>
      <h1>Exposure</h1>
      <p className="small">Real trades only. Net = B-book customers&apos; buys minus sells; the house holds the opposite. A-book trades are covered at the LP. Limit per symbol: {formatVolume(limit)} lots net.</p>
      {near.length ? <Banner tone="error" title="Near the limit">{near.map((l) => `${l.symbol} ${pct(l.limitUsedBp)}`).join(', ')}. New trades that add to it are refused.</Banner> : null}
      {!book.priced ? <Banner tone="pending" title="Some prices are missing">Results leave out trades without a fresh price.</Banner> : null}
      <Card title="By symbol">
        {lines.length ? (
          <table className="tbl">
            <thead><tr><th>Symbol</th><th>Trades</th><th>Buy lots</th><th>Sell lots</th><th>Net lots</th><th>Of limit</th><th>A book lots</th><th>Customers&apos; result</th><th>House result</th></tr></thead>
            <tbody>{lines.map((l) => (
              <tr key={l.symbol}>
                <td><strong>{l.symbol}</strong></td>
                <td className="num">{l.trades}</td>
                <td className="num">{formatVolume(l.buyCentilots)}</td>
                <td className="num">{formatVolume(l.sellCentilots)}</td>
                <td className="num"><strong>{lots(l.netCentilots)}</strong></td>
                <td className="num">{pct(l.limitUsedBp)}</td>
                <td className="num">{formatVolume(l.aBookCentilots)}</td>
                <td className="num">{l.customerPnl.map((c) => <div key={c.currency}>{money(c.minor, c.currency)}</div>)}{l.unpriced ? <div className="small">{l.unpriced} without price</div> : null}</td>
                <td className="num">{l.customerPnl.map((c) => <div key={c.currency}>{money(-c.minor, c.currency)}</div>)}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No open real trades.</p>}
      </Card>
    </>
  );
}
