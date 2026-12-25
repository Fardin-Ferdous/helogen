import type { Metadata } from 'next';
import { Card, StatusPill } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { copyOverview, customerLabels, money } from '@/lib/queries';
import { waitingControls } from '@/lib/waiting-controls';
import { CustomerControl, mayAsk } from '../../components/customer-control';

export const metadata: Metadata = { title: 'Copy trading' };

export default async function CopyTrading() {
  const { staff } = await requireStaff('copy.view');
  const s = (await services())!;
  const [o, waiting] = await Promise.all([copyOverview(s), waitingControls(s)]);
  const who = await customerLabels(s, staff, o.strategies.map((x) => x.ownerId));
  const close = mayAsk(staff, 'close_strategy');
  return (
    <>
      <h1>Copy trading</h1>
      <p className="row"><StatusPill tone="info">{o.activeCopies} active copies</StatusPill> <StatusPill tone="neutral">{o.copiedDeals} copied trades</StatusPill> <StatusPill tone="pending">{o.stoppedByStopLoss} stopped by stop level</StatusPill></p>
      <p className="small">{close ? 'Closing a strategy stops every copy of it. Investors get their money back on the next engine run. ' : ''}To pause all copying at once, use Emergency switches → &quot;Pause copy trading&quot;.</p>
      <Card>
        {!o.strategies.length ? <p className="small">No strategies.</p> : (
          <table className="tbl">
            <thead><tr><th>Strategy</th><th>Provider</th><th>Status</th><th>Fee</th><th>Active copies</th><th>Money copying</th><th>Fees paid</th><th>Since</th>{close ? <th /> : null}</tr></thead>
            <tbody>{o.strategies.map((x) => (
              <tr key={x.id}><td>{x.name}</td><td><a href={`/customers/${x.ownerId}`}>{who.get(x.ownerId)}</a></td><td><StatusPill tone={x.status === 'active' ? 'success' : 'neutral'}>{x.status}</StatusPill></td><td>{x.feePct}%</td>
                <td className="num">{x.active}</td><td className="num">{money(x.copiedMinor, x.currency)}</td><td className="num">{money(x.feesMinor, x.currency)}</td><td className="small nowrap">{x.createdAt}</td>
                {close ? <td>{x.status === 'active' ? <CustomerControl staff={staff} action="close_strategy" customerId={x.ownerId} waiting={waiting} hidden={{ strategyId: x.id }} /> : null}</td> : null}</tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
