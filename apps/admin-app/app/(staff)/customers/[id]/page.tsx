import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Banner, Card, SelectField, StatusPill, TextField, type Tone } from '@helogen/ui';
import { can, type CustomerAction } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { customerDetail, money } from '@/lib/queries';
import { customerControl, LOGIN_RESULT } from '@/lib/customer-page';
import { CUSTOMER_ACTION_LABEL } from '@/lib/customer-control';
import { ActionForm, Submit } from '../../../components/forms';
import { CustomerControl as Control, mayAsk } from '../../../components/customer-control';
import { requestAction } from '../../../actions';
import { pinCheckAction } from '../../../support-actions';

export const metadata: Metadata = { title: 'Customer' };

const STATUS_TONE: Record<string, Tone> = { active: 'success', locked: 'error', closed: 'neutral', archived: 'neutral', pending: 'pending', executed: 'success', rejected: 'error', expired: 'neutral' };
const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

export default async function Customer({ params }: { params: Promise<{ id: string }> }) {
  const { staff } = await requireStaff('customers.view');
  const s = (await services())!;
  const { id } = await params;
  const c = await customerDetail(s, staff, id);
  if (!c) notFound();
  const [ctl, hasPhoto] = await Promise.all([
    customerControl(s, staff, c.id),
    c.full ? s.query('SELECT 1 FROM user_avatars WHERE user_id = $1', [c.id]).then((r) => r.length > 0, () => false) : Promise.resolve(false),
  ]);
  if (!ctl) notFound();
  await s.staff.audit(staff.id, c.full ? 'customer.view_personal' : 'customer.view', id);
  const admin = staff.roles.includes('admin');
  const sign = ctl.signIn;
  const pending = ctl.requests.filter((r) => r.status === 'pending');
  const waiting = new Set(pending.map((r) => `${r.action}:${r.target ?? ''}`));
  const anyAccountControl = (['leverage', 'archive_account', 'reinstate_account'] as const).some((a) => mayAsk(staff, a));
  return (
    <>
      <a className="small" href="/customers">← Customers</a>
      <h1 style={{ display: 'flex', alignItems: 'center', gap: 14 }}>{hasPhoto ? <img src={`/api/customer-photo/${c.id}`} alt="" width={56} height={56} style={{ borderRadius: '50%', objectFit: 'cover' }} /> : null}<span>{c.name ?? c.email}</span></h1>
      <p className="row">
        <StatusPill tone={STATUS_TONE[c.status] ?? 'neutral'}>{c.status === 'active' ? 'Sign-in on' : c.status === 'locked' ? 'Sign-in locked' : 'Closed'}</StatusPill>
        {sign ? <StatusPill tone={sign.twoStep ? 'success' : 'pending'}>{sign.twoStep ? '2-step on' : '2-step off'}</StatusPill> : null}
        {sign ? <StatusPill tone="info">{sign.sessions === 1 ? '1 session' : `${sign.sessions} sessions`}</StatusPill> : null}
        {pending.length ? <StatusPill tone="pending">{pending.length === 1 ? '1 request waiting' : `${pending.length} requests waiting`}</StatusPill> : null}
      </p>
      {!c.full ? <p className="small">Personal data is masked for your role.</p> : null}
      {ctl.failed.length ? <Banner tone="pending" title="Some parts could not be loaded">Reload the page to try again. Missing: {ctl.failed.join(', ')}.</Banner> : null}
      <nav className="filters" aria-label="On this page">
        <a href="#sign-in">Sign-in</a><a href="#accounts">Trading accounts</a><a href="#trades">Open trades</a><a href="#copy">Copy trading</a>
        <a href="#verification">Verification</a>{can(staff, 'support.tickets') || can(staff, 'support.pin') ? <a href="#support">Support</a> : null}<a href="#money">Money</a><a href="#requests">Requests</a>
      </nav>

      <div className="grid-2">
        <Card title="Customer">
          <dl className="kv">
            <dt>Email</dt><dd>{c.email}</dd><dt>Phone</dt><dd>{c.phone ?? '—'}</dd><dt>Country</dt><dd>{c.country}</dd>
            <dt>Status</dt><dd>{c.status}</dd><dt>Since</dt><dd>{c.createdAt}</dd><dt>Id</dt><dd className="small">{c.id}</dd>
          </dl>
        </Card>
        <Card title="Sign-in and safety">
          <span id="sign-in" />
          {sign ? (
            <dl className="kv">
              <dt>Sign-in</dt><dd>{sign.status === 'active' ? 'On' : sign.status === 'locked' ? 'Locked by staff' : 'Closed'}</dd>
              <dt>2-step sign-in</dt><dd>{sign.twoStep ? 'On' : 'Off'}</dd>
              <dt>Signed in now</dt><dd>{sign.sessions === 1 ? '1 session' : `${sign.sessions} sessions`}</dd>
            </dl>
          ) : <p className="small">Could not read the sign-in state.</p>}
          <p className="small">{admin ? 'Your changes take effect at once and are recorded.' : 'An admin approves each change before it happens.'}</p>
          {sign && sign.status === 'active' ? <Control staff={staff} waiting={waiting} action="lock" customerId={c.id} note="Stops every sign-in and ends all sessions now. Money and open trades stay as they are." /> : null}
          {sign && sign.status === 'locked' ? <Control staff={staff} waiting={waiting} action="unlock" customerId={c.id} note="The customer can sign in again with their own password." /> : null}
          {sign && sign.sessions > 0 ? <Control staff={staff} waiting={waiting} action="sign_out" customerId={c.id} note="Ends every session. The customer can sign in again." /> : null}
          {sign && sign.twoStep ? <Control staff={staff} waiting={waiting} action="reset_two_step" customerId={c.id} note="For a lost phone, after you checked who the customer is. Removes the authenticator app, recovery codes and passkeys. Withdrawals pause for 24 hours and the customer gets an email." /> : null}
        </Card>
      </div>

      <Card title="Recent sign-ins">
        {!ctl.logins.length ? <p className="small">No sign-ins yet.</p> : (
          <table className="tbl"><thead><tr><th>When</th><th>Result</th><th>Network</th></tr></thead>
            <tbody>{ctl.logins.map((l, i) => <tr key={i}><td className="small nowrap">{when(l.at)}</td><td>{LOGIN_RESULT[l.result] ?? l.result}</td><td className="small">{l.ip ?? '—'}</td></tr>)}</tbody></table>
        )}
        {!c.full ? <p className="small">Network addresses are shortened for your role.</p> : null}
      </Card>

      <Card title="Trading accounts">
        <span id="accounts" />
        {!ctl.accounts.length ? <p className="small">No trading accounts.</p> : (
          <table className="tbl">
            <thead><tr><th>Account</th><th>Type</th><th>Leverage</th><th>Balance</th><th>Open trades</th><th>Status</th>{anyAccountControl ? <th>Change</th> : null}</tr></thead>
            <tbody>{ctl.accounts.map((a) => (
              <tr key={a.id}>
                <td>#{a.number} <span className="small">{a.kind}</span></td><td>{a.typeName}</td><td className="num">1:{a.leverage}</td>
                <td className="num">{money(a.balanceMinor, a.currency)}</td><td className="num">{a.openTrades}</td>
                <td><StatusPill tone={STATUS_TONE[a.status] ?? 'neutral'}>{a.status}</StatusPill></td>
                {anyAccountControl ? (
                  <td>
                    {a.status === 'active' ? (
                      <Control staff={staff} waiting={waiting} action="leverage" customerId={c.id} hidden={{ accountId: a.id }}>
                        <SelectField label="New leverage" name="leverage" defaultValue={String(a.leverageOptions.find((l) => l !== a.leverage) ?? a.leverage)}
                          options={a.leverageOptions.map((l) => ({ value: String(l), label: `1:${l}`, disabled: l === a.leverage }))} />
                      </Control>
                    ) : null}
                    {a.status === 'active' && mayAsk(staff, 'archive_account') ? (
                      a.archiveBlocked ? <p className="small">Archive: {a.archiveBlocked}</p> : (
                        <Control staff={staff} waiting={waiting} action="archive_account" customerId={c.id} hidden={{ accountId: a.id }} note="The customer cannot use it until it is reinstated." />
                      )
                    ) : null}
                    {a.status === 'archived' ? <Control staff={staff} waiting={waiting} action="reinstate_account" customerId={c.id} hidden={{ accountId: a.id }} /> : null}
                  </td>
                ) : null}
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>

      <Card title="Open trades">
        <span id="trades" />
        {!ctl.trades.length ? <p className="small">No open trades.</p> : (
          <table className="tbl">
            <thead><tr><th>Ticket</th><th>Market</th><th>Side</th><th>Lots</th><th>Account</th><th>Opened</th>{can(staff, 'positions.view') ? <th /> : null}</tr></thead>
            <tbody>{ctl.trades.map((t) => (
              <tr key={t.id}><td>#{t.ticket}</td><td>{t.symbol}</td><td>{t.side === 'buy' ? 'Buy' : 'Sell'}</td><td className="num">{t.lots}</td><td>#{t.account}</td><td className="small nowrap">{when(t.openedAt)}</td>
                {can(staff, 'positions.view') ? <td><a href={`/positions?account=${encodeURIComponent(t.account)}&close=${t.id}`}>Close trade →</a></td> : null}</tr>
            ))}</tbody>
          </table>
        )}
      </Card>

      <Card title="Copy trading">
        <span id="copy" />
        {!ctl.strategies.length && !ctl.copies.length ? <p className="small">No strategies and no copies.</p> : null}
        {ctl.strategies.length ? (
          <table className="tbl">
            <thead><tr><th>Strategy (as provider)</th><th>Account</th><th>Investors</th><th>Status</th>{mayAsk(staff, 'close_strategy') ? <th /> : null}</tr></thead>
            <tbody>{ctl.strategies.map((x) => (
              <tr key={x.id}><td>{x.name}</td><td>#{x.account}</td><td className="num">{x.investors}</td><td><StatusPill tone={x.status === 'active' ? 'success' : 'neutral'}>{x.status}</StatusPill></td>
                {mayAsk(staff, 'close_strategy') ? (
                  <td>{x.status === 'active' ? (
                    <Control staff={staff} waiting={waiting} action="close_strategy" customerId={c.id} hidden={{ strategyId: x.id }} note="Every copy stops and investors get their money back on the next engine run." />
                  ) : null}</td>
                ) : null}
              </tr>
            ))}</tbody>
          </table>
        ) : null}
        {ctl.copies.length ? (
          <table className="tbl">
            <thead><tr><th>Copying (as investor)</th><th>Invested</th><th>Since</th><th>Status</th></tr></thead>
            <tbody>{ctl.copies.map((x, i) => <tr key={i}><td>{x.strategy}</td><td className="num">{money(x.investedMinor, x.currency)}</td><td className="small nowrap">{x.startedAt.toISOString().slice(0, 10)}</td><td>{x.status}</td></tr>)}</tbody>
          </table>
        ) : null}
      </Card>

      <div className="grid-2">
        <Card title="Verification">
          <span id="verification" />
          <p><StatusPill tone={c.kyc.level === 'full' ? 'success' : c.kyc.level === 'basic' ? 'pending' : 'neutral'}>{c.kyc.level}</StatusPill>
            {c.kyc.expired ? <StatusPill tone="error">30 days passed</StatusPill> : null}{c.kyc.underReview ? <StatusPill tone="error">money blocked (AML)</StatusPill> : null}</p>
          <dl className="kv">{Object.entries(c.kyc.steps).flatMap(([k, v]) => [<dt key={`${k}t`}>{k}</dt>, <dd key={`${k}d`}>{v}</dd>])}</dl>
          {c.cases.length ? <p className="small">Open AML cases: {c.cases.map((x) => x.rule).join(', ')} — <a href="/aml">AML cases →</a></p> : null}
        </Card>
        {c.full && c.profile ? (
          <Card title="Profile (compliance)">
            <dl className="kv">{Object.entries(c.profile).flatMap(([k, v]) => [<dt key={`${k}t`}>{k}</dt>, <dd key={`${k}d`}>{String(v)}</dd>])}</dl>
          </Card>
        ) : null}
      </div>
      {c.full ? (
        <Card title="Documents (compliance)">
          {c.submissions.length === 0 ? <p className="small">None.</p> : (
            <table className="tbl"><thead><tr><th>Kind</th><th>Type</th><th>Status</th><th>Files</th></tr></thead>
              <tbody>{c.submissions.map((x) => (
                <tr key={x.id}><td>{x.kind}</td><td>{x.docType}</td><td>{x.status}{x.rejectReason ? ` — ${x.rejectReason}` : ''}</td>
                  <td>{c.docs.filter((d) => d.submissionId === x.id).map((d) => <a key={d.id} href={`/api/documents/${d.id}`} target="_blank" rel="noopener noreferrer">{d.side} </a>)}</td></tr>
              ))}</tbody></table>
          )}
          <p className="small">Opening a document is recorded in the audit log.</p>
        </Card>
      ) : null}

      {can(staff, 'support.tickets') || can(staff, 'support.pin') ? (
        <div className="grid-2">
          {can(staff, 'support.tickets') ? (
            <Card title="Support tickets">
              <span id="support" />
              {!ctl.tickets.length ? <p className="small">No tickets.</p> : (
                <table className="tbl"><thead><tr><th>Ticket</th><th>Topic</th><th>Status</th><th>Last change</th></tr></thead>
                  <tbody>{ctl.tickets.map((t) => <tr key={t.id}><td><a href={`/support/${t.id}`}>#{t.number}</a> <span className="small">{t.channel}</span></td><td>{t.category}</td><td>{t.status.replace('_', ' ')}</td><td className="small nowrap">{t.updatedAt.toISOString().slice(0, 10)}</td></tr>)}</tbody></table>
              )}
            </Card>
          ) : null}
          {can(staff, 'support.pin') ? (
            <Card title="Caller check: support PIN">
              {!can(staff, 'support.tickets') ? <span id="support" /> : null}
              <p className="small">Ask the caller for their 6-digit support PIN and type it here. You only learn right or wrong; 3 wrong tries lock it for 1 hour and the customer is told. Every check is logged.</p>
              <ActionForm action={pinCheckAction} resetOnOk>
                <input type="hidden" name="customerId" value={c.id} />
                <TextField label="PIN the caller says" name="pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} />
                <Submit variant="secondary">Check PIN</Submit>
              </ActionForm>
            </Card>
          ) : null}
        </div>
      ) : null}

      <Card title="Money accounts">
        <span id="money" />
        <table className="tbl"><thead><tr><th>Account</th><th>Balance</th>{can(staff, 'adjustments.request') ? <th>Ask for an adjustment (an admin approves)</th> : null}</tr></thead>
          <tbody>{c.accounts.map((a) => (
            <tr key={a.id}><td>{a.kind === 'wallet' ? 'Wallet' : `Trading #${a.number}`}</td><td className="num">{money(a.balanceMinor, a.currency)}</td>
              {can(staff, 'adjustments.request') ? (
                <td>
                  <ActionForm action={requestAction} className="inline-form">
                    <input type="hidden" name="kind" value="balance_adjustment" /><input type="hidden" name="customerId" value={c.id} /><input type="hidden" name="accountId" value={a.id} />
                    <TextField label="Amount (+/−)" name="amount" inputMode="decimal" maxLength={14} placeholder="25.00" />
                    <TextField label="Reason" name="reason" maxLength={500} />
                    <Submit variant="secondary">Ask</Submit>
                  </ActionForm>
                </td>
              ) : null}
            </tr>
          ))}</tbody></table>
      </Card>
      {can(staff, 'exports.request') ? (
        <Card title="Export this customer's data (an admin approves)">
          <ActionForm action={requestAction} className="inline-form">
            <input type="hidden" name="kind" value="data_export" /><input type="hidden" name="customerId" value={c.id} />
            <TextField label="Reason (for example: data request from the customer)" name="reason" maxLength={500} />
            <Submit variant="secondary">Ask for export</Submit>
          </ActionForm>
        </Card>
      ) : null}
      <Card title="Recent money activity">
        {!c.history.length ? <p className="small">No money activity yet.</p> : (
          <table className="tbl"><thead><tr><th>When</th><th>Type</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>{c.history.map((h) => <tr key={h.id}><td className="small nowrap">{h.createdAt.toISOString().slice(0, 16).replace('T', ' ')}</td><td>{h.type}</td><td className="num">{money(h.amountMinor, h.currency)}</td><td>{h.status}</td></tr>)}</tbody></table>
        )}
      </Card>

      <Card title="Requests about this customer">
        <span id="requests" />
        {!ctl.requests.length ? <p className="small">No requests yet.</p> : (
          <table className="tbl"><thead><tr><th>What</th><th>Asked</th><th>Status</th><th>Result</th></tr></thead>
            <tbody>{ctl.requests.map((r) => (
              <tr key={r.id}><td>{r.summary || CUSTOMER_ACTION_LABEL[r.action as CustomerAction] || r.action}</td><td className="small nowrap">{when(r.createdAt)}</td>
                <td><StatusPill tone={STATUS_TONE[r.status] ?? 'neutral'}>{r.status}</StatusPill></td>
                <td className="small">{r.status === 'pending' ? <a href="/approvals">Approvals →</a> : r.status !== 'executed' ? '—'
                  : !r.result ? <a href="/approvals">Not carried out yet. Try again →</a> : r.result.done === false ? `Not done: ${String(r.result.reason ?? '')}` : 'Done'}</td></tr>
            ))}</tbody></table>
        )}
      </Card>
    </>
  );
}
