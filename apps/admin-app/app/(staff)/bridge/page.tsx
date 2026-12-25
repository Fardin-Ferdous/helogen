import type { Metadata } from 'next';
import { Card, Banner } from '@helogen/ui';
import { bridgeOverview } from '@helogen/trading';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { retryBridgeJobAction } from '../../trading-actions';

export const metadata: Metadata = { title: 'MT4/MT5 bridge' };

const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const KIND: Record<string, string> = {
  account_open: 'Open account', leverage: 'Leverage', trading_password: 'Trading password', demo_balance: 'Demo balance', archive: 'Archive', reinstate: 'Reinstate', balance: 'Money',
};

// MT4/MT5 accounts: the login on the MetaTrader server and every change sent there, in order (Step 10).
// The Helogen ledger is the master; "Sent" is the money the server has been told about.
export default async function Bridge() {
  await requireStaff('positions.view');
  const s = (await services())!;
  const o = await bridgeOverview(s.query);
  const production = process.env.NODE_ENV === 'production';
  return (
    <>
      <h1>MT4/MT5 bridge</h1>
      <p className="small">Each MT4/MT5 account gets a login on the MetaTrader server. Every money move and account change is sent there, in order.</p>
      {production
        ? <Banner tone="error" title="No MetaTrader server connected">MT4/MT5 jobs wait until a real bridge is connected. Customers cannot log in to MetaTrader yet.</Banner>
        : <Banner tone="info" title="Sandbox server">This is a practice server inside the worker. Nothing reaches a real MetaTrader server.</Banner>}
      {o.failed ? <Banner tone="error" title="Jobs need a look">{o.failed} refused. That account's later jobs wait until you try again.</Banner> : null}
      <Card title="Totals">
        <p className="small">Accounts {o.accounts} · with login {o.linked} · jobs waiting {o.pending}{o.oldestPending ? ` (oldest ${when(o.oldestPending)})` : ''} · sent {o.done} · refused {o.failed}</p>
      </Card>
      <Card title="Accounts">
        {o.rows.length ? (
          <table className="tbl">
            <thead><tr><th>Account</th><th>Kind</th><th>Platform</th><th>Server</th><th>Login</th><th>Waiting</th><th>Refused</th><th>Helogen balance</th><th>Sent</th><th>Note</th></tr></thead>
            <tbody>{o.rows.map((r) => (
              <tr key={r.number}>
                <td className="num">{r.number}</td><td>{r.kind === 'real' ? 'Real' : 'Demo'}</td><td>{r.platform.toUpperCase()}</td><td className="small nowrap">{r.server}</td>
                <td className="num">{r.login ?? 'Not yet'}</td><td className="num">{r.pending}</td><td className="num">{r.failed}</td>
                <td className="num">{r.ledgerMinor === null ? '—' : money(r.ledgerMinor, r.currency)}</td>
                <td className="num">{r.kind === 'real' ? money(r.sentMinor, r.currency) : '—'}</td>
                <td className="small">{r.lastError ?? (r.kind === 'real' && r.ledgerMinor !== null && r.ledgerMinor !== r.sentMinor ? 'Money still on its way' : '')}</td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No MT4/MT5 accounts yet.</p>}
      </Card>
      <Card title="Refused jobs">
        {o.failedJobs.length ? (
          <table className="tbl">
            <thead><tr><th>Account</th><th>Job</th><th>Amount</th><th>Tries</th><th>Reason</th><th>When</th><th /></tr></thead>
            <tbody>{o.failedJobs.map((j) => (
              <tr key={j.id}>
                <td className="num">{j.number}</td><td>{KIND[j.kind] ?? j.kind}</td><td className="num">{j.amountMinor === null ? '—' : money(j.amountMinor, j.currency)}</td>
                <td className="num">{j.attempts}</td><td className="small">{j.lastError ?? ''}</td><td className="small nowrap">{j.at ? when(j.at) : ''}</td>
                <td>
                  <ActionForm action={retryBridgeJobAction}>
                    <input type="hidden" name="id" value={j.id} />
                    <Submit>Try again</Submit>
                  </ActionForm>
                </td>
              </tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No refused jobs.</p>}
      </Card>
    </>
  );
}
