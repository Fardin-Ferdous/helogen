import type { Metadata } from 'next';
import { Card, Banner, TextField, SelectField } from '@helogen/ui';
import { deskFilter, formatVolume, pointsText } from '@helogen/trading';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestPositionCloseAction } from '../../trading-actions';

export const metadata: Metadata = { title: 'Open trades' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// Dealing desk (Step 8): every open trade with its current price and result, as the customer sees it. Staff can ask
// to close a trade at the market price; an admin must approve before it closes (an admin's own request closes it at once).
export default async function Positions({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('positions.view');
  const s = (await services())!;
  const q = await searchParams;
  const f = deskFilter({ kind: q.kind, symbol: q.symbol, account: q.account });
  const [book, pending] = await Promise.all([s.desk.trading.deskBook(s.desk.accountFor), s.staff.requests('pending')]);
  const asked = new Set(pending.filter((r) => r.kind === 'position_close').map((r) => String(r.payload.positionId)));
  const rows = book.rows.filter((r) => (f.kind === 'all' || r.position.accountKind === f.kind) && (!f.symbol || r.position.symbol === f.symbol) && (!f.account || r.accountNumber === f.account))
    .sort((a, b) => b.position.openedAt.getTime() - a.position.openedAt.getTime());
  const shown = rows.slice(0, 500);
  const closing = typeof q.close === 'string' ? rows.find((r) => r.position.id === q.close) : undefined;
  const keep = new URLSearchParams({ kind: f.kind, ...(f.symbol ? { symbol: f.symbol } : {}), ...(f.account ? { account: f.account } : {}) });
  return (
    <>
      <h1>Open trades</h1>
      <p className="small">Every open trade, priced as the customer sees it. Result includes commission and swap.</p>
      <Card title="Filter">
        <form method="get" className="grid-2">
          <SelectField label="Accounts" name="kind" defaultValue={f.kind} options={[{ value: 'real', label: 'Real' }, { value: 'demo', label: 'Demo' }, { value: 'all', label: 'All' }]} />
          <TextField label="Symbol" name="symbol" defaultValue={f.symbol ?? ''} maxLength={12} />
          <TextField label="Account number" name="account" defaultValue={f.account ?? ''} maxLength={12} inputMode="numeric" />
          <div className="row"><button type="submit" className="h-btn h-btn--primary h-btn--md">Show</button> <a className="h-btn h-btn--ghost h-btn--md" href="/positions">Clear</a></div>
        </form>
      </Card>
      {!book.priced ? <Banner tone="pending" title="Some prices are missing">Trades without a fresh price show no result.</Banner> : null}
      {book.truncated ? <Banner tone="pending" title="List cut short">Only the first {book.rows.length} trades are counted.</Banner> : null}
      {closing ? (
        <Card title={`Close trade #${closing.position.ticket}`}>
          <p className="small">{closing.position.side === 'buy' ? 'Buy' : 'Sell'} {formatVolume(closing.position.volume)} lots {closing.position.symbol} on {closing.position.accountKind} account {closing.accountNumber}. It closes at the market price when an admin approves (at once if you are an admin).</p>
          {asked.has(closing.position.id) ? <p className="small">A close is already waiting for approval.</p> : (
            <ActionForm action={requestPositionCloseAction}>
              <input type="hidden" name="positionId" value={closing.position.id} />
              <TextField label="Reason (the approver and the audit log see it)" name="reason" maxLength={500} required />
              <Submit>Ask to close trade</Submit>
            </ActionForm>
          )}
        </Card>
      ) : null}
      <Card title={`Trades (${rows.length})`}>
        {shown.length ? (
          <table className="tbl">
            <thead><tr><th>Ticket</th><th>Account</th><th>Symbol</th><th>Side</th><th>Lots</th><th>Open</th><th>Now</th><th>Swap</th><th>Result</th><th>Opened</th><th /></tr></thead>
            <tbody>{shown.map(({ position: p, accountNumber, nowPoints, pnlMinor }) => (
              <tr key={p.id}>
                <td className="num">{p.ticket}</td>
                <td>{accountNumber} <span className="small">{p.accountKind}</span></td>
                <td><strong>{p.symbol}</strong></td>
                <td>{p.side === 'buy' ? 'Buy' : 'Sell'}</td>
                <td className="num">{formatVolume(p.volume)}</td>
                <td className="num">{pointsText(p.openPricePoints, p.digits)}</td>
                <td className="num">{nowPoints === null ? '—' : pointsText(nowPoints, p.digits)}</td>
                <td className="num">{money(p.swapMinor, p.currency)}</td>
                <td className="num">{pnlMinor === null ? '—' : money(pnlMinor, p.currency)}</td>
                <td className="small nowrap">{when(p.openedAt)}</td>
                <td>{asked.has(p.id) ? <span className="small">Close asked</span> : <a href={`/positions?${keep.toString()}&close=${p.id}`}>Close…</a>}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No open trades match.</p>}
        {rows.length > shown.length ? <p className="small">Showing the newest 500. Filter to see others.</p> : null}
      </Card>
    </>
  );
}
