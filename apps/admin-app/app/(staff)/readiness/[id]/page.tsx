import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, Banner, StatusPill, TextField, SelectField } from '@helogen/ui';
import { readinessCategory, integrationSlot, FINDING_NEXT, FINDING_SEVERITIES } from '@helogen/config';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { readinessSections, terminalChecklist } from '@/lib/readiness';
import { STATE_TONE, stateLabel, when, ACTIVATION_LABEL } from '@/lib/readiness-ui';
import { ActionForm, Submit } from '../../../components/forms';
import { IntegrationEditCard } from '../../../components/integration-edit';
import { runReadinessChecksAction, uploadReadinessDocAction, withdrawReadinessDocAction, requestReadinessSignOffAction, addFindingAction, setFindingAction } from '../../../readiness-actions';

export const metadata: Metadata = { title: 'Production readiness' };
const ACCEPT = 'application/pdf,image/jpeg,image/png';
const STATUS_LABEL: Record<string, string> = { open: 'Open', fixed: 'Fixed (needs retest)', retest_passed: 'Retest passed', retest_failed: 'Retest failed', accepted: 'Risk accepted' };

type Row = { label: string; ok: boolean | null; note: string };
function ResultRows({ rows }: { rows: Row[] }) {
  return (
    <table className="tbl">
      <thead><tr><th>Item</th><th>Result</th><th>Details</th></tr></thead>
      <tbody>{rows.map((r, i) => (
        <tr key={i}><td>{r.label}</td><td><StatusPill tone={r.ok === null ? 'neutral' : r.ok ? 'success' : 'error'}>{r.ok === null ? 'Needs a person' : r.ok ? 'Pass' : 'Not yet'}</StatusPill></td><td className="small">{r.note}</td></tr>
      ))}</tbody>
    </table>
  );
}

// One readiness section: the guided flow (details → documents → automatic check → two-admin sign-off → switch on).
export default async function ReadinessSection({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('readiness.manage');
  const { id } = await params;
  const c = readinessCategory(id);
  if (!c) notFound();
  const s = (await services())!;
  const q = await searchParams;
  const [views, events, names, requests, findings] = await Promise.all([readinessSections(s), s.readiness.events(c.id, 40), staffNames(s), s.staff.requests('pending'), c.id === 'pentest' ? s.readiness.findings() : Promise.resolve([])]);
  const v = views.find((x) => x.c.id === c.id)!;
  const editing = typeof q.edit === 'string' && c.slots.some((x) => x.id === q.edit) ? integrationSlot(q.edit) ?? null : null;
  const waiting = requests.filter((r) => (r.kind === 'readiness_verify' && r.payload.category === c.id) || (r.kind === 'integration_settings' && c.slots.some((x) => x.id === r.payload.slot)));
  const checklist = c.id === 'terminal' ? await terminalChecklist(s, views) : null;
  const data = (v.lastCheck?.data ?? {}) as Record<string, Record<string, unknown>>;
  const wallet = data.wallet_onchain as { networks?: { network: string; chainId: number; answered: number | null; ok: boolean; tokens: { symbol: string; contract: string; onChainSymbol: string | null; decimals: number | null; ok: boolean }[] }[] } | undefined;
  const domains = data.domains_https as { domains?: { role: string; host: string; ok: boolean; note: string }[] } | undefined;
  const signedOff = v.signOff?.kind === 'verified' && !v.signOffStale;

  return (
    <>
      <p className="small"><a href="/readiness">← Production readiness</a></p>
      <h1>{c.n}. {c.title}</h1>
      <p><StatusPill tone={STATE_TONE[v.state]}>{stateLabel(v.state)}</StatusPill></p>
      <p className="small">{c.why}</p>
      {v.blockers.length ? <Banner tone={v.state === 'failed' || v.state === 'suspended' ? 'error' : 'info'} title="What stands in the way">{v.blockers.map((b, i) => <p key={i} className="small">{b}</p>)}</Banner> : null}
      {v.warnings.length ? <Banner tone="error" title="Dates to act on">{v.warnings.map((w, i) => <p key={i} className="small">{w}</p>)}</Banner> : null}
      {waiting.length ? <Banner tone="info" title={`${waiting.length} request(s) waiting for an admin`}><p className="small"><a href="/approvals">Approvals →</a></p></Banner> : null}

      {editing ? <IntegrationEditCard slot={editing} view={s.integrations.view(editing.id)} closeHref={`/readiness/${c.id}`} /> : null}

      {c.slots.length ? (
        <Card title="1. Details">
          <p className="small">Saved encrypted. An admin&apos;s change applies at once. Secrets show only their last characters.</p>
          {c.slots.map((x) => {
            const slot = integrationSlot(x.id)!;
            const view = s.integrations.view(x.id);
            return (
              <div key={x.id} className="stack">
                <h3>{slot.name} <a className="small" href={`/readiness/${c.id}?edit=${x.id}`}>Edit</a></h3>
                <table className="tbl">
                  <tbody>{slot.fields.map((f) => {
                    const cur = view?.fields.find((y) => y.key === f.key);
                    const needed = x.need.includes(f.key);
                    return <tr key={f.key}><td>{f.label}{needed ? '' : <span className="small"> (optional)</span>}</td><td className="num">{cur?.shown || (needed ? <StatusPill tone="pending">Needed</StatusPill> : '—')}</td></tr>;
                  })}</tbody>
                </table>
                {view?.updatedAt ? <p className="small">Changed {when(view.updatedAt)}</p> : null}
              </div>
            );
          })}
        </Card>
      ) : null}

      {c.documents.length ? (
        <Card title={`${c.slots.length ? 2 : 1}. Proof documents`}>
          {v.docs.length ? (
            <table className="tbl">
              <thead><tr><th>Document</th><th>Reference</th><th>Expires</th><th>Uploaded</th><th>Fingerprint</th><th /></tr></thead>
              <tbody>{v.docs.map((d) => (
                <tr key={d.id}>
                  <td><a href={`/api/readiness-docs/${d.id}`}>{d.title}</a><div className="small">{c.documents.find((k) => k.kind === d.docKind)?.label}</div></td>
                  <td className="small">{d.reference ?? '—'}</td>
                  <td className="small">{d.expiresOn ?? '—'}</td>
                  <td className="small nowrap">{when(d.at)} · {names.get(d.uploadedBy) ?? '—'}</td>
                  <td className="small num">{d.sha256.slice(0, 12)}…</td>
                  <td>
                    <ActionForm action={withdrawReadinessDocAction} className="inline-form">
                      <input type="hidden" name="id" value={d.id} />
                      <Submit variant="ghost">Withdraw</Submit>
                    </ActionForm>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          ) : <p className="small">No documents yet.</p>}
          <ActionForm action={uploadReadinessDocAction} resetOnOk>
            <input type="hidden" name="category" value={c.id} />
            <div className="grid-2">
              <SelectField label="Kind" name="docKind" options={c.documents.map((k) => ({ value: k.kind, label: `${k.label}${k.required ? '' : ' (optional)'}` }))} />
              <TextField label="Title" name="title" maxLength={120} hint="Optional. The kind is used if empty." />
              <TextField label="Reference on the document" name="reference" maxLength={120} hint="Optional, for example the licence number" />
              <TextField label="Expiry date" name="expiresOn" maxLength={10} hint={c.documents.some((k) => k.expires) ? 'YYYY-MM-DD. Needed for documents that expire.' : 'YYYY-MM-DD, if it has one'} />
              <TextField label="File (PDF, JPG or PNG, under 1 MB)" name="file" type="file" accept={ACCEPT} required />
            </div>
            <Submit>Upload document</Submit>
          </ActionForm>
        </Card>
      ) : null}

      {c.checks.length ? (
        <Card title="Automatic check" actions={
          <ActionForm action={runReadinessChecksAction} className="inline-form">
            <input type="hidden" name="category" value={c.id} />
            <Submit variant="secondary">Run check</Submit>
          </ActionForm>
        }>
          {v.lastCheck ? (
            <div className="stack">
              <p><StatusPill tone={v.lastCheck.ok ? 'success' : 'error'}>{v.lastCheck.ok ? 'Passed' : 'Not passed'}</StatusPill> <span className="small">{when(v.lastCheck.at)}{v.check ? '' : ' · out of date (details changed or older than 7 days): run it again'}</span></p>
              {v.lastCheck.detail.split(' | ').map((line, i) => <p key={i} className="small">{line}</p>)}
            </div>
          ) : <p className="small">Not run yet. The check only reads: it never sends a message, moves money or places a trade.</p>}
          {wallet?.networks?.length ? (
            <table className="tbl">
              <thead><tr><th>Network</th><th>Chain ID</th><th>Token</th><th>Contract</th><th>On chain</th><th>Result</th></tr></thead>
              <tbody>{wallet.networks.flatMap((n) => (n.tokens.length ? n.tokens : [{ symbol: '—', contract: '', onChainSymbol: null, decimals: null, ok: n.ok }]).map((t, i) => (
                <tr key={`${n.network}-${i}`}><td>{n.network}</td><td className="num">{n.chainId}{n.answered !== null && n.answered !== n.chainId ? ` (RPC said ${n.answered})` : ''}</td><td>{t.symbol}</td>
                  <td className="small"><code>{t.contract}</code></td><td className="small">{t.onChainSymbol ?? '—'} · {t.decimals ?? '—'} decimals</td>
                  <td><StatusPill tone={t.ok && n.answered === n.chainId ? 'success' : 'error'}>{t.ok && n.answered === n.chainId ? 'Confirmed' : 'Mismatch'}</StatusPill></td></tr>
              )))}</tbody>
            </table>
          ) : null}
          {domains?.domains?.length ? <ResultRows rows={domains.domains.map((d) => ({ label: `${d.role}: ${d.host}`, ok: d.ok, note: d.note }))} /> : null}
          {checklist ? <><h3>Live trading checklist</h3><ResultRows rows={checklist} /></> : null}
        </Card>
      ) : null}

      {c.verification !== 'none' ? (
        <Card title="Two-admin sign-off">
          <p className="small">{c.verification === 'legal' ? 'After your lawyer approves the texts, an admin confirms it here.' : 'An admin confirms they checked the outside proof (the register entry, the bank letter, the signed agreement).'}</p>
          {v.signOff ? (
            <p className="small">
              <StatusPill tone={signedOff ? 'success' : 'error'}>{v.signOff.kind === 'verified' ? (v.signOffStale ? 'Signed off, then changed' : 'Signed off') : 'Sign-off withdrawn'}</StatusPill> {when(v.signOff.at)}. {v.signOff.detail}
            </p>
          ) : <p className="small">Not signed off.</p>}
          <ActionForm action={requestReadinessSignOffAction} resetOnOk>
            <input type="hidden" name="category" value={c.id} />
            <input type="hidden" name="action" value={signedOff ? 'withdraw' : 'verify'} />
            <TextField label={signedOff ? 'Why withdraw it' : 'What you checked, and where'} name="evidence" maxLength={300} required hint={signedOff ? 'For example: the regulator suspended the licence' : 'For example: licence SEC-123 matches the regulator\'s public register on 13 Dec'} />
            <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
            <Submit variant={signedOff ? 'danger' : 'primary'}>{signedOff ? 'Ask to withdraw the sign-off' : 'Ask for sign-off'}</Submit>
          </ActionForm>
        </Card>
      ) : null}

      {c.id === 'pentest' ? (
        <Card title="Findings from the external test">
          <p className="small">Add each finding from the firm&apos;s report. Only a passed retest closes a critical or high finding. Internal scans are not added here.</p>
          {findings.length ? (
            <table className="tbl">
              <thead><tr><th>Ref</th><th>Finding</th><th>Severity</th><th>Status</th><th>Change</th></tr></thead>
              <tbody>{findings.map((f) => (
                <tr key={f.id}>
                  <td className="num">{f.ref}</td>
                  <td>{f.title}<div className="small">{f.component}{f.note ? ` · ${f.note}` : ''}</div></td>
                  <td><StatusPill tone={f.severity === 'critical' || f.severity === 'high' ? 'error' : f.severity === 'medium' ? 'pending' : 'neutral'}>{f.severity}</StatusPill></td>
                  <td className="small">{STATUS_LABEL[f.status]}</td>
                  <td>{FINDING_NEXT[f.status].length ? (
                    <ActionForm action={setFindingAction} className="inline-form">
                      <input type="hidden" name="id" value={f.id} />
                      <SelectField label="New status" name="status" options={FINDING_NEXT[f.status].map((x) => ({ value: x, label: STATUS_LABEL[x]! }))} />
                      <TextField label="Note" name="note" maxLength={2000} />
                      <Submit variant="secondary">Save</Submit>
                    </ActionForm>
                  ) : <span className="small">Closed</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : <p className="small">No findings recorded.</p>}
          <ActionForm action={addFindingAction} resetOnOk>
            <div className="grid-2">
              <TextField label="Reference" name="ref" maxLength={30} required hint="As in the report, for example F-01" />
              <SelectField label="Severity" name="severity" options={FINDING_SEVERITIES.map((x) => ({ value: x, label: x }))} />
              <TextField label="Title" name="title" maxLength={200} required />
              <TextField label="Component" name="component" maxLength={120} required hint="For example: client API, staff portal" />
            </div>
            <TextField label="Note" name="note" maxLength={2000} />
            <Submit>Add finding</Submit>
          </ActionForm>
        </Card>
      ) : null}

      <Card title="Switching it on">
        <p className="small"><strong>{ACTIVATION_LABEL[c.activation]}.</strong> {c.activationNote}</p>
        {v.liveNote ? <p className="small">{v.liveNote}</p> : null}
        {c.links?.length ? <p className="small">{c.links.map((l, i) => <span key={l.href}>{i ? ' · ' : ''}<a href={l.href}>{l.label}</a></span>)}</p> : null}
      </Card>

      <Card title="What you need to supply">
        <ul className="small">{c.inputs.map((x) => <li key={x}>{x}</li>)}</ul>
      </Card>

      <Card title="History">
        {events.length ? (
          <table className="tbl">
            <thead><tr><th>When</th><th>What</th><th>Result</th><th>Who</th></tr></thead>
            <tbody>{events.map((e) => (
              <tr key={e.id}><td className="small nowrap">{when(e.at)}</td><td className="small">{e.detail}</td>
                <td>{e.ok === null ? '—' : <StatusPill tone={e.ok ? 'success' : 'error'}>{e.kind === 'check' ? (e.ok ? 'Passed' : 'Failed') : e.kind}</StatusPill>}</td>
                <td className="small">{e.staffId ? names.get(e.staffId) ?? '—' : e.requestId ? 'An admin' : 'System'}</td></tr>
            ))}</tbody>
          </table>
        ) : <p className="small">Nothing yet.</p>}
      </Card>
    </>
  );
}
