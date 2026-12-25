import type { Metadata } from 'next';
import { Card, Banner, StatusPill, TextField, SelectField } from '@helogen/ui';
import { rulesText, type GroupRow } from '@helogen/trading';
import { maskEmail } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestPricingGroupAction, requestClientPricingAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Pricing groups' };
const dec = (m: number | null) => (m === null ? '—' : (m / 100).toFixed(2));

function GroupForm({ g }: { g: GroupRow | null }) {
  return (
    <ActionForm action={requestPricingGroupAction} resetOnOk={!g}>
      <input type="hidden" name="isNew" value={g ? 'false' : 'true'} />
      {g ? <input type="hidden" name="code" value={g.code} /> : null}
      <div className="grid-2">
        {g ? null : <TextField label="Code (cannot change later)" name="code" maxLength={31} required hint="Small letters, e.g. vip-gold" />}
        <TextField label="Name" name="name" defaultValue={g?.name ?? ''} maxLength={60} required />
      </div>
      <label className="h-field"><span className="h-field__label">Rules: one per line, SYMBOL SPREAD% COMMISSION (use - for not set, * for all other symbols)</span>
        <textarea className="h-input h-textarea" name="rules" rows={6} maxLength={6000} defaultValue={g ? rulesText(g.rules) : '* 80 -\nEURUSD 60 -'} aria-label="Rules" /></label>
      <label className="row"><input type="checkbox" name="enabled" defaultChecked={g?.enabled ?? true} /> On</label>
      <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
      <Submit>{g ? 'Ask to save changes' : 'Ask to add group'}</Submit>
    </ActionForm>
  );
}

// Pricing groups (per-symbol spread and commission) and a customer's own pricing. Priority for every new trade:
// the customer's own value, then their group's rule for the symbol, then the group's "*" rule, then the account type.
export default async function Pricing({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('pricing.edit');
  const s = (await services())!;
  const q = await searchParams;
  const [groups, clients, requests, names] = await Promise.all([s.pricing.allGroups(true), s.pricing.clientList(), s.staff.requests('pending'), staffNames(s)]);
  const editing = typeof q.edit === 'string' ? groups.find((g) => g.code === q.edit) ?? null : null;
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && (r.payload.section === 'pricing_groups' || r.payload.section === 'client_pricing'));
  const customer = typeof q.customer === 'string' && /^[0-9a-f-]{36}$/i.test(q.customer) ? q.customer : '';
  const current = customer ? clients.find((c) => c.user_id === customer.toLowerCase()) : undefined;
  return (
    <>
      <h1>Pricing groups</h1>
      <p className="small">For each new trade: the customer&apos;s own value wins, then their group&apos;s rule for the symbol, then the group&apos;s * rule, then the account type. Every change needs an admin&apos;s approval. Open trades keep the commission they opened with.</p>
      {waiting.length ? (
        <Banner tone="info" title={`${waiting.length} change(s) waiting for an admin`}>
          {waiting.map((r) => <p key={r.id} className="small">{String(r.payload.summary)} · asked by {names.get(r.requestedBy) ?? '—'}. <a href="/approvals">Approvals →</a></p>)}
        </Banner>
      ) : null}
      <Card title={`Groups (${groups.length})`}>
        {!groups.length ? <p className="small">No groups yet. Every customer trades at their account type&apos;s terms.</p> : (
          <table className="tbl">
            <thead><tr><th>Group</th><th>Rules (symbol · spread % · commission)</th><th>Customers</th><th>State</th><th /></tr></thead>
            <tbody>{groups.map((g) => (
              <tr key={g.code}>
                <td><strong>{g.name}</strong><div className="small">{g.code}</div></td>
                <td className="small num">{g.rules.slice(0, 6).map((r) => <div key={r.symbol}>{r.symbol} · {r.spread_percent === null ? '—' : `${r.spread_percent}%`} · {dec(r.commission_per_lot_minor)}</div>)}{g.rules.length > 6 ? <div>+ {g.rules.length - 6} more</div> : null}</td>
                <td className="small num">{clients.filter((c) => c.group_code === g.code).length}</td>
                <td><StatusPill tone={g.enabled ? 'success' : 'neutral'}>{g.enabled ? 'On' : 'Off'}</StatusPill></td>
                <td><a className="small" href={`/pricing?edit=${g.code}`}>Edit</a></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title={editing ? `Edit ${editing.name}` : 'Add a pricing group'}>{editing ? <FocusHere /> : null}
        {editing ? <p className="small"><a href="/pricing">Cancel edit</a></p> : null}
        <GroupForm key={editing?.code ?? 'new'} g={editing} />
      </Card>
      <Card title={`Customers with their own pricing (${clients.length})`}>
        {!clients.length ? <p className="small">None yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Customer</th><th>Group</th><th>Own spread</th><th>Own commission</th><th>Note</th><th /></tr></thead>
            <tbody>{clients.map((c) => (
              <tr key={c.user_id}>
                <td className="small">{maskEmail(c.email)}<div className="num">{c.user_id.slice(0, 8)}…</div></td>
                <td className="small">{c.group_code ?? '—'}</td>
                <td className="small num">{c.spread_percent === null ? '—' : `${c.spread_percent}%`}</td>
                <td className="small num">{dec(c.commission_per_lot_minor)}</td>
                <td className="small">{c.note || '—'}</td>
                <td><a className="small" href={`/pricing?customer=${c.user_id}`}>Edit</a></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title={current ? 'Change customer pricing' : 'Set a customer’s pricing'}>{current ? <FocusHere /> : null}
        <ActionForm action={requestClientPricingAction} resetOnOk={!current} key={current?.user_id ?? 'new'}>
          <div className="grid-2">
            <TextField label="Customer ID" name="userId" defaultValue={current?.user_id ?? customer} maxLength={36} required hint="From the Customers page" />
            <SelectField label="Pricing group" name="group" defaultValue={current?.group_code ?? ''} options={[{ value: '', label: 'None (account type terms)' }, ...groups.filter((g) => g.enabled).map((g) => ({ value: g.code, label: g.name }))]} />
            <TextField label="Own spread % (empty = not set)" name="spreadPercent" defaultValue={current?.spread_percent === null || !current ? '' : String(current.spread_percent)} maxLength={3} inputMode="numeric" numeric />
            <TextField label="Own commission per lot (empty = not set)" name="commission" defaultValue={current?.commission_per_lot_minor == null ? '' : dec(current.commission_per_lot_minor)} maxLength={8} inputMode="decimal" numeric />
            <TextField label="Note (staff only)" name="note" defaultValue={current?.note ?? ''} maxLength={200} />
          </div>
          <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
          <Submit>Ask to save</Submit>
        </ActionForm>
      </Card>
    </>
  );
}
