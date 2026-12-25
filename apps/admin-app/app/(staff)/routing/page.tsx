import type { Metadata } from 'next';
import { Card, Banner, TextField, SelectField } from '@helogen/ui';
import { lpOverview, scopeText, bookText, formatVolume, type RouteRow } from '@helogen/trading';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { requestRoutingAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'A/B book' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const KINDS = [{ value: 'default', label: 'Everyone else (default)' }, { value: 'symbol', label: 'A symbol' }, { value: 'group', label: 'A pricing group' }, { value: 'user', label: 'One customer' }];

// Which book new REAL trades go to: B = Helogen takes the other side; A = the trade is copied to the liquidity provider.
// Most specific rule wins: customer, pricing group, symbol, default. Every change needs an admin's approval.
export default async function Routing({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('positions.view');
  const s = (await services())!;
  const q = await searchParams;
  const [rules, lp, requests] = await Promise.all([s.routing.list(true), lpOverview(s.query), s.staff.requests('pending')]);
  const editing: RouteRow | undefined = typeof q.edit === 'string' ? rules.find((r) => r.scope === q.edit) : undefined;
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && r.payload.section === 'routing_rules');
  const anyA = rules.some((r) => r.active && r.book === 'a');
  const mayAsk = staff.roles.some((r) => r === 'admin' || r === 'finance');
  const kindOf = (scope: string) => (scope === 'default' ? 'default' : scope.slice(0, scope.indexOf(':')));
  const valueOf = (scope: string) => (scope === 'default' ? '' : scope.slice(scope.indexOf(':') + 1));
  return (
    <>
      <h1>A/B book</h1>
      <p className="small">B book: Helogen takes the other side. A book: the trade is copied to the liquidity provider (LP). Demo trades are always B book.</p>
      {anyA && process.env.NODE_ENV === 'production' ? <Banner tone="error" title="No live LP connected">A-book orders wait until a real LP is connected.</Banner> : null}
      {lp.failed || lp.rejected ? <Banner tone="error" title="LP orders need a look">{lp.failed} failed, {lp.rejected} rejected. Those trades are not covered at the LP.</Banner> : null}
      <Card title="Rules">
        <table className="tbl">
          <thead><tr><th>Who</th><th>Book</th><th>On</th><th>Note</th><th /></tr></thead>
          <tbody>{rules.map((r) => (
            <tr key={r.scope}>
              <td>{scopeText(r.scope)}</td><td>{bookText(r.book)}</td><td>{r.active ? 'Yes' : 'No'}</td><td className="small">{r.note}</td>
              <td>{mayAsk ? <a href={`/routing?edit=${encodeURIComponent(r.scope)}`}>Change…</a> : null}</td>
            </tr>
          ))}</tbody>
        </table>
        {waiting.length ? <p className="small">Waiting for approval: {waiting.map((w) => String(w.payload.summary)).join('; ')}</p> : null}
      </Card>
      {mayAsk ? (
        <Card title={editing ? `Change rule: ${scopeText(editing.scope)}` : 'Add a rule'}>{editing ? <FocusHere /> : null}
          <ActionForm action={requestRoutingAction} key={editing?.scope ?? 'new'} resetOnOk={!editing}>
            {editing ? (<><input type="hidden" name="kind" value={kindOf(editing.scope)} /><input type="hidden" name="value" value={valueOf(editing.scope)} /></>) : (
              <div className="grid-2">
                <SelectField label="Rule for" name="kind" options={KINDS} required />
                <TextField label="Symbol, group code or customer ID" name="value" maxLength={60} hint="Empty for the default rule" />
              </div>
            )}
            <div className="grid-2">
              <SelectField label="Book" name="book" defaultValue={editing?.book ?? 'b'} options={[{ value: 'b', label: bookText('b') }, { value: 'a', label: bookText('a') }]} />
              <SelectField label="Rule on" name="active" defaultValue={editing ? String(editing.active) : 'true'} options={[{ value: 'true', label: 'On' }, { value: 'false', label: 'Off' }]} />
            </div>
            <TextField label="Note" name="note" defaultValue={editing?.note ?? ''} maxLength={200} />
            <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
            <Submit>Ask to save rule</Submit>
          </ActionForm>
        </Card>
      ) : null}
      <Card title="LP orders">
        <p className="small">Waiting {lp.pending}{lp.oldestPending ? ` (oldest ${when(lp.oldestPending)})` : ''} · filled {lp.filled} · rejected {lp.rejected} · failed {lp.failed}</p>
        {lp.latest.length ? (
          <table className="tbl">
            <thead><tr><th>Trade</th><th>Leg</th><th>Symbol</th><th>Side</th><th>Lots</th><th>Status</th><th>LP price</th><th>LP</th><th>Tries</th><th>Note</th><th>Created</th></tr></thead>
            <tbody>{lp.latest.map((o) => (
              <tr key={o.id}>
                <td className="num">{o.ticket}</td><td>{o.leg === 'open' ? 'Open' : 'Close'}</td><td>{o.symbol}</td><td>{o.side === 'buy' ? 'Buy' : 'Sell'}</td>
                <td className="num">{formatVolume(o.volume)}</td><td>{o.status}</td><td className="num">{o.fillPrice ?? '—'}</td>
                <td className="small">{o.provider ?? '—'}{o.lpRef ? ` ${o.lpRef}` : ''}</td><td className="num">{o.attempts}</td>
                <td className="small">{o.lastError ?? ''}</td><td className="small nowrap">{when(o.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No LP orders yet.</p>}
      </Card>
    </>
  );
}
