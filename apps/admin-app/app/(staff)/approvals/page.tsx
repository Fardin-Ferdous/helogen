import type { Metadata } from 'next';
import { Card, StatusPill, type Tone } from '@helogen/ui';
import { APPROVAL_RULES, type ApprovalRequest } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames, money, SWITCH_LABEL } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { voteAction, retryAction } from '../../actions';

export const metadata: Metadata = { title: 'Approvals' };
const TONE: Record<string, Tone> = { pending: 'pending', executed: 'success', rejected: 'error', expired: 'neutral' };

function describe(r: ApprovalRequest): string {
  const p = r.payload;
  switch (r.kind) {
    case 'balance_adjustment': return `Balance adjustment of ${money(BigInt(String(p.amountMinor)), '').trim()} for customer ${String(p.customerId).slice(0, 8)}…`;
    case 'data_export': return `Export all data of customer ${String(p.customerId).slice(0, 8)}…`;
    case 'kill_switch': return `${p.engage ? 'Turn ON' : 'Turn OFF'}: ${SWITCH_LABEL[String(p.key)] ?? String(p.key)}`;
    case 'payment_settings': {
      const what = p.action === 'set_address' ? `Set the company deposit wallet to ${String(p.address)}`
        : p.action === 'add_provider' ? `Add payment provider "${String(p.name)}"` : p.action === 'edit_provider' ? `Change payment provider "${String(p.name)}"`
        : `${p.action === 'enable_provider' ? 'Turn ON' : 'Turn OFF'} payment provider ${String(p.code)}`;
      const d = (p.details ?? null) as Record<string, string> | null;
      return d ? `${what}: ${[d.bankName, d.accountName, d.accountNumber, d.branch, d.swift, d.routing].filter(Boolean).join(' · ')}` : what;
    }
    case 'trading_settings': return String(p.summary ?? p.section);
    case 'customer_control': return String(p.summary ?? p.action);
    case 'position_close': return `Close trade #${String(p.ticket)} (${String(p.side)} ${String(p.lots)} lots ${String(p.symbol)}) on ${String(p.kind)} account ${String(p.account)} at the market price`;
    case 'integration_settings': {
      const name = String(p.name ?? p.slot);
      if (p.action === 'save') return `API integrations: save ${name}: ${Object.entries((p.summary ?? {}) as Record<string, string>).map(([k, v]) => `${k} ${v}`).join(' · ')}`;
      return `API integrations: ${p.action === 'enable' ? 'turn ON' : p.action === 'disable' ? 'turn OFF' : 'remove the saved keys of'} ${name}`;
    }
    case 'readiness_verify': return `Production readiness: ${p.action === 'verify' ? 'confirm the outside proof of' : 'WITHDRAW the sign-off of'} "${String(p.name ?? p.category)}". Checked: ${String(p.evidence ?? '')}`;
    case 'role_change': return p.action === 'invite' ? `Invite ${String(p.email)} as ${(p.roles as string[]).join(', ')}` : `${String(p.action)} staff ${String(p.staffId).slice(0, 8)}…${p.roles ? ` → ${(p.roles as string[]).join(', ')}` : ''}`;
  }
}

export default async function Approvals() {
  const { staff } = await requireStaff();
  const s = (await services())!;
  const [pending, recent, names] = await Promise.all([s.staff.requests('pending'), s.staff.requests(null), staffNames(s)]);
  const closed = recent.filter((r) => r.status !== 'pending').slice(0, 30);
  const mayApprove = (r: ApprovalRequest) => APPROVAL_RULES[r.kind].approve.some((x) => staff.roles.includes(x));
  return (
    <>
      <h1>Approvals</h1>
      <p className="small">Sensitive changes by finance, compliance or support happen only after an admin approves. An admin&apos;s own changes apply at once.</p>
      <Card title={`Waiting (${pending.length})`}>
        {pending.length === 0 ? <p className="small">Nothing waiting.</p> : (
          <table className="tbl">
            <thead><tr><th>What</th><th>Why</th><th>Asked by</th><th>Expires</th><th /></tr></thead>
            <tbody>
              {pending.map((r) => (
                <tr key={r.id}>
                  <td>{describe(r)}</td><td>{r.reason}</td><td>{names.get(r.requestedBy) ?? '—'}</td>
                  <td className="small nowrap">{r.expiresAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</td>
                  <td>
                    {mayApprove(r) ? (
                        <ActionForm action={voteAction} className="inline-form">
                          <input type="hidden" name="id" value={r.id} />
                          <Submit name="vote" value="approve">Approve</Submit>
                          <Submit name="vote" value="reject" variant="secondary">Reject</Submit>
                        </ActionForm>
                      ) : <span className="small">{r.requestedBy === staff.id ? 'Your request — waiting for an admin' : `Needs: ${APPROVAL_RULES[r.kind].approve.join(' or ')}`}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card title="Recently decided">
        <table className="tbl">
          <thead><tr><th>What</th><th>Asked by</th><th>Decided by</th><th>Result</th><th /></tr></thead>
          <tbody>
            {closed.map((r) => (
              <tr key={r.id}>
                <td>{describe(r)}</td><td>{names.get(r.requestedBy) ?? '—'}</td>
                <td>{r.votes.map((v) => `${names.get(v.staffId) ?? '—'} (${v.vote})`).join(', ') || '—'}</td>
                <td className="json"><StatusPill tone={TONE[r.status]!}>{r.status}</StatusPill>{r.result || r.status === 'executed' ? <span className="small break">{r.result ? JSON.stringify(r.result) : 'not carried out yet'}</span> : null}</td>
                <td>{r.status === 'executed' && !r.result && mayApprove(r) ? <ActionForm action={retryAction} className="inline-form"><input type="hidden" name="id" value={r.id} /><Submit variant="secondary">Try again</Submit></ActionForm> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
