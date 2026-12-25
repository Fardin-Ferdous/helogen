import type { Metadata } from 'next';
import { Card, Banner, StatusPill } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { readinessSections } from '@/lib/readiness';
import { STATE_TONE, stateLabel, when, ACTIVATION_LABEL } from '@/lib/readiness-ui';
import { ActionForm, Submit } from '../../components/forms';
import { runReadinessChecksAction } from '../../readiness-actions';

export const metadata: Metadata = { title: 'Production readiness' };

// Production readiness (owner's final brief, 2026-12-12): every item the company must supply or prove before launch.
// Keys and company facts are saved like API integrations (encrypted, admins only). Nothing here deploys, spends money
// or switches on real payments or trading: money and trading connections are switched on by the developer.
export default async function Readiness() {
  await requireStaff('readiness.manage');
  const s = (await services())!;
  const [views, requests] = await Promise.all([readinessSections(s), s.staff.requests('pending')]);
  const waiting = requests.filter((r) => r.kind === 'readiness_verify' || (r.kind === 'integration_settings' && views.some((v) => v.c.slots.some((x) => x.id === r.payload.slot))));
  const count = (pred: (st: string) => boolean) => views.filter((v) => pred(v.state)).length;
  const warnings = views.flatMap((v) => v.warnings.map((w) => ({ id: v.c.id, title: v.c.title, w })));
  const failed = views.filter((v) => v.state === 'failed' || v.state === 'suspended');

  return (
    <>
      <h1>Production readiness</h1>
      <p className="small">Everything needed before launch, in one place. Typing a value in never marks it verified: an admin confirms the outside proof. Payments, MetaTrader, liquidity and real trading are switched on by the developer, never from this page.</p>
      <p className="small">
        {count((st) => st === 'active')} active · {count((st) => st === 'ready_for_activation')} ready · {count((st) => ['connection_verified', 'awaiting_external_approval', 'awaiting_legal_verification'].includes(st))} waiting for outside proof · {count((st) => ['configured', 'awaiting_information'].includes(st))} in progress · {count((st) => st === 'not_configured')} not started · {failed.length} failed or suspended
      </p>
      {warnings.length ? (
        <Banner tone="error" title="Dates to act on">
          {warnings.map((x, i) => <p key={i} className="small"><a href={`/readiness/${x.id}`}>{x.title}</a>: {x.w}</p>)}
        </Banner>
      ) : null}
      {waiting.length ? (
        <Banner tone="info" title={`${waiting.length} request(s) waiting for an admin`}>
          <p className="small"><a href="/approvals">Approvals →</a></p>
        </Banner>
      ) : null}
      <Card title="Sections" actions={
        <ActionForm action={runReadinessChecksAction} className="inline-form">
          <input type="hidden" name="category" value="all" />
          <Submit variant="secondary">Run all checks</Submit>
        </ActionForm>
      }>
          <table className="tbl">
            <thead><tr><th>#</th><th>Section</th><th>Status</th><th>What stands in the way</th><th>Last check</th><th>Switch on</th></tr></thead>
            <tbody>{views.map((v) => (
              <tr key={v.c.id}>
                <td className="num">{v.c.n}</td>
                <td><a href={`/readiness/${v.c.id}`}><strong>{v.c.title}</strong></a>{v.liveNote ? <div className="small">{v.liveNote}</div> : null}</td>
                <td><StatusPill tone={STATE_TONE[v.state]}>{stateLabel(v.state)}</StatusPill></td>
                <td className="small">{v.blockers[0] ?? '—'}{v.blockers.length > 1 ? ` (+${v.blockers.length - 1} more)` : ''}</td>
                <td className="small nowrap">{v.lastCheck ? <>{v.lastCheck.ok ? 'Passed' : 'Failed'} · {when(v.lastCheck.at)}</> : v.c.checks.length ? 'Not run' : 'No automatic check'}</td>
                <td className="small">{ACTIVATION_LABEL[v.c.activation]}</td>
              </tr>
            ))}</tbody>
          </table>
      </Card>
      <p className="small">Keys for outside services are also listed on <a href="/integrations">API integrations</a>. Every change here is in the <a href="/audit">audit log</a>.</p>
    </>
  );
}
