import type { Metadata } from 'next';
import { Card, Banner, StatusPill, type Tone } from '@helogen/ui';
import { INTEGRATIONS, integrationSlot, type IntegrationSlot, type IntegrationState } from '@helogen/config';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { testIntegrationAction } from '../../integration-actions';
import { IntegrationEditCard } from '../../components/integration-edit';

export const metadata: Metadata = { title: 'API integrations' };
const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const STATE: Record<IntegrationState, { tone: Tone; label: string }> = {
  connected: { tone: 'success', label: 'Connected' },
  free: { tone: 'success', label: 'Free · on' },
  empty: { tone: 'neutral', label: 'Empty' },
  off: { tone: 'error', label: 'Off' },
  saved: { tone: 'pending', label: 'Key saved · needs setup' },
  page: { tone: 'neutral', label: 'Not set' },
};
const SOURCE: Record<string, string> = { saved: 'saved here', env: 'from server settings', default: 'free default', none: '' };

// Every outside service the platform uses (owner, 2026-12-12). Admins paste a key; as soon as it is saved it is
// stored encrypted and used within seconds, with no restart. Keys are never shown in full.
export default async function Integrations({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('integrations.manage');
  const s = (await services())!;
  const q = await searchParams;
  await s.integrations.refresh();
  const [requests, names, wallet] = await Promise.all([s.staff.requests('pending'), staffNames(s), s.payments.depositAddress()]);
  const waiting = requests.filter((r) => r.kind === 'integration_settings');
  const editing = typeof q.edit === 'string' ? integrationSlot(q.edit) ?? null : null;
  // Company records (licence, bank, domains, ...) live on the Production readiness page.
  const services_ = INTEGRATIONS.filter((i) => i.kind !== 'record');
  const groups = [...new Set(services_.map((i) => i.group))];
  const stateOf = (i: IntegrationSlot): IntegrationState => (i.kind === 'page' ? (wallet ? 'connected' : 'page') : s.integrations.view(i.id)!.state);
  const counts = services_.reduce((m, i) => { const st = stateOf(i); m[st === 'free' ? 'connected' : st] = (m[st === 'free' ? 'connected' : st] ?? 0) + 1; return m; }, {} as Record<string, number>);

  return (
    <>
      <h1>API integrations</h1>
      <p className="small">Paste a key here and the feature turns on as soon as you save it. Keys are stored encrypted and never shown in full.</p>
      <p className="small">{counts.connected ?? 0} connected · {counts.empty ?? 0} empty · {counts.saved ?? 0} waiting for setup · {counts.off ?? 0} off</p>
      {waiting.length ? (
        <Banner tone="info" title={`${waiting.length} change(s) waiting for an admin`}>
          {waiting.map((r) => <p key={r.id} className="small">{String(r.payload.action)}: {String(r.payload.name ?? r.payload.slot)} · asked by {names.get(r.requestedBy) ?? '—'}. <a href="/approvals">Approvals →</a></p>)}
        </Banner>
      ) : null}

      <p className="small">Licence, bank accounts, domains and other launch items: <a href="/readiness">Production readiness →</a></p>
      {editing ? <IntegrationEditCard slot={editing} view={s.integrations.view(editing.id)} closeHref="/integrations" /> : null}

      {groups.map((g) => (
        <Card key={g} title={g}>
          <table className="tbl tbl--int">
            <thead><tr><th>Service</th><th>What it powers</th><th>Cost</th><th>Status</th><th>Values</th><th /></tr></thead>
            <tbody>{services_.filter((i) => i.group === g).map((i) => {
              const v = i.kind === 'page' ? null : s.integrations.view(i.id)!;
              const st = STATE[stateOf(i)];
              return (
                <tr key={i.id}>
                  <td><strong>{i.name}</strong>{i.examples ? <div className="small">{i.examples}</div> : null}</td>
                  <td className="small">{i.powers}{i.kind === 'vendor' ? ' The connection is built once you choose the company.' : ''}</td>
                  <td className="small">{i.cost === 'free' ? 'Free' : 'Paid'}</td>
                  <td><StatusPill tone={st.tone}>{i.kind === 'page' && wallet ? 'Set' : st.label}</StatusPill></td>
                  <td className="small">
                    {i.kind === 'page' ? (wallet ? <code className="break">{wallet.address}</code> : 'No address yet') : null}
                    {i.kind === 'keyless' && v?.state !== 'off' ? 'No key needed' : null}
                    {v?.fields.map((f) => <div key={f.key}>{f.label}: {f.shown ? <span className="num">{f.shown}</span> : '—'}{f.shown && SOURCE[f.source] ? ` (${SOURCE[f.source]})` : ''}</div>)}
                    {v?.updatedAt ? <div>Changed {when(v.updatedAt)}</div> : null}
                  </td>
                  <td className="stack">
                    {i.kind === 'page' && i.link ? <a className="small" href={i.link.href}>{i.link.label}</a> : null}
                    {i.kind !== 'page' && (i.fields.length || i.group === 'Live prices') ? <a className="small" href={`/integrations?edit=${i.id}`}>{i.fields.length ? 'Edit' : 'On / off'}</a> : null}
                    {i.testable ? (
                      <ActionForm action={testIntegrationAction} className="inline-form">
                        <input type="hidden" name="slot" value={i.id} />
                        <Submit variant="secondary">Test connection</Submit>
                      </ActionForm>
                    ) : null}
                  </td>
                </tr>
              );
            })}</tbody>
          </table>
        </Card>
      ))}
    </>
  );
}
