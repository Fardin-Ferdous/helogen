import type { Metadata } from 'next';
import { Card, StatusPill, TextField, SelectField } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { customerLabels, money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { PLAN_KINDS, PLAN_KIND_NAMES, rateText, ratesText } from '@helogen/support';
import { partnerDecisionAction, partnerUplineAction, requestPartnerLevelAction, partnerPlanAction, requestPartnerPlanAction } from '../../support-actions';

export const metadata: Metadata = { title: 'Partners' };

export default async function Partners() {
  const { staff } = await requireStaff('partners.manage');
  const s = (await services())!;
  const [list, levels, requests, plans] = await Promise.all([s.growth.partners(), s.growth.levelSplits(), s.staff.requests('pending'), s.growth.plans()]);
  const who = await customerLabels(s, staff, list.map((p) => p.userId));
  const active = list.filter((p) => p.status === 'active');
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && r.payload.section === 'ib_level_splits');
  const waitingPlans = requests.filter((r) => r.kind === 'trading_settings' && r.payload.section === 'partner_plans');
  const pct = (bp: number) => `${(bp / 100).toFixed(2).replace(/\.?0+$/, '')} %`;
  return (
    <>
      <h1>Partners</h1>
      <p className="small">Partners earn a rate per lot their clients trade on real accounts (0–20 USD), held 30 days. Partners see their clients only as numbers. Every decision is in the audit log.</p>
      <Card>
        {!list.length ? <p className="small">No applications yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Customer</th><th>Status</th><th>Website (text only)</th><th>Plan</th><th>Rate / lot</th><th>Plan</th><th>Upline</th><th>Decide</th></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.userId}>
                <td><a href={`/customers/${p.userId}`}>{who.get(p.userId)}</a><br /><span className="small">applied {p.appliedAt.toISOString().slice(0, 10)}</span></td>
                <td><StatusPill tone={p.status === 'active' ? 'success' : p.status === 'applied' ? 'pending' : 'neutral'}>{p.status}</StatusPill></td>
                <td>{p.website}</td>
                <td className="small" style={{ maxInlineSize: 320, whiteSpace: 'pre-wrap' }}>{p.plan}</td>
                <td>{p.rateMinorPerLot !== null ? money(p.rateMinorPerLot, 'USD') : '—'}</td>
                <td>
                  <ActionForm action={partnerPlanAction}>
                    <input type="hidden" name="userId" value={p.userId} />
                    <SelectField label="Plan" name="planCode" defaultValue={p.planCode ?? ''} options={[{ value: '', label: 'Own rate per lot' }, ...plans.map((pl) => ({ value: pl.code, label: pl.name }))]} />
                    <Submit variant="secondary">Save plan</Submit>
                  </ActionForm>
                </td>
                <td>
                  <ActionForm action={partnerUplineAction}>
                    <input type="hidden" name="userId" value={p.userId} />
                    <SelectField label="Upline" name="parentId" defaultValue={p.parentId ?? ''} options={[{ value: '', label: 'None' }, ...active.filter((a) => a.userId !== p.userId).map((a) => ({ value: a.userId, label: who.get(a.userId) ?? a.userId.slice(0, 8) }))]} />
                    <Submit variant="secondary">Save upline</Submit>
                  </ActionForm>
                </td>
                <td>
                  <ActionForm action={partnerDecisionAction}>
                    <input type="hidden" name="userId" value={p.userId} />
                    {p.status === 'applied' ? (<>
                      <TextField label="Rate (USD per lot)" name="rate" inputMode="decimal" maxLength={5} placeholder="5" />
                      <div className="row"><Submit name="do" value="approve">Approve</Submit></div>
                      <TextField label="Reason (to reject)" name="reason" maxLength={300} />
                      <div className="row"><Submit variant="danger" name="do" value="reject">Reject</Submit></div>
                    </>) : p.status === 'active' ? (<>
                      <TextField label="Reason (to suspend)" name="reason" maxLength={300} />
                      <Submit variant="danger" name="do" value="suspend">Suspend</Submit>
                    </>) : p.status === 'suspended' ? <Submit name="do" value="resume">Resume</Submit> : <span className="small">{p.reason ?? ''}</span>}
                  </ActionForm>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
      <Card title="Partner plans">
        <p className="small">A plan sets how partners are paid: USD per lot, or a share of what we earn on the trade. Special rates can be set per symbol and account type. A CPA pays once per client who is verified and deposited the minimum. Paid after the same 30-day hold. Changes need an admin&apos;s approval and count for new trades only.</p>
        {plans.length ? (
          <table className="tbl">
            <thead><tr><th>Plan</th><th>Pays</th><th>Special rates</th><th>CPA</th><th>Partners</th></tr></thead>
            <tbody>{plans.map((pl) => (
              <tr key={pl.code}>
                <td>{pl.name}<br /><span className="small">{pl.code}</span></td>
                <td>{PLAN_KIND_NAMES[pl.kind]}: {rateText(pl.baseRate, pl.kind)}</td>
                <td className="small" style={{ whiteSpace: 'pre-wrap' }}>{pl.rates.length ? ratesText(pl.rates) : '—'}</td>
                <td>{pl.cpaMinor > 0n ? `${money(pl.cpaMinor, 'USD')} after ${money(pl.cpaMinDepositMinor, 'USD')}` : '—'}</td>
                <td>{pl.partners}</td>
              </tr>))}</tbody>
          </table>
        ) : <p className="small">No plans yet. Every partner gets their own rate per lot.</p>}
        {waitingPlans.length ? <p className="small">Waiting for approval: {waitingPlans.map((w) => String(w.payload.summary)).join('; ')}</p> : null}
        <ActionForm action={requestPartnerPlanAction} resetOnOk>
          <div className="grid-2">
            <TextField label="Code (new or existing)" name="code" maxLength={31} placeholder="gold" required />
            <TextField label="Name" name="name" maxLength={60} required />
            <SelectField label="Pays" name="kind" options={PLAN_KINDS.map((k) => ({ value: k, label: PLAN_KIND_NAMES[k] }))} required />
            <TextField label="Rate (USD per lot, or percent)" name="rate" inputMode="decimal" maxLength={6} required />
            <TextField label="CPA in USD (0 for none)" name="cpa" inputMode="decimal" maxLength={8} defaultValue="0" />
            <TextField label="CPA minimum deposit in USD" name="cpaMinDeposit" inputMode="decimal" maxLength={10} defaultValue="100" />
          </div>
          <label className="h-field"><span className="h-field__label">Special rates, one per line: SYMBOL TYPE RATE (* for all)</span>
            <textarea className="h-input h-textarea" name="rates" rows={3} maxLength={6000} placeholder="XAUUSD * 8" aria-label="Special rates" /></label>
          <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
          <Submit>Ask to save plan</Submit>
        </ActionForm>
      </Card>
      <Card title="Partner levels">
        <p className="small">When a partner earns, the partners above them get a share of it on top. The partner keeps all of theirs. Levels can be added, not removed: set 0 % to stop paying one. Changes need an admin&apos;s approval.</p>
        <table className="tbl">
          <thead><tr><th>Level above</th><th>Share of the partner&apos;s commission</th><th>Changed</th></tr></thead>
          <tbody>{levels.map((l) => <tr key={l.level}><td>{l.level === 1 ? '1 (direct upline)' : l.level}</td><td>{pct(l.shareBp)}</td><td className="small nowrap">{l.updatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC</td></tr>)}</tbody>
        </table>
        <p className="small">The partner tree may be {levels.length + 1} levels deep.</p>
        {waiting.length ? <p className="small">Waiting for approval: {waiting.map((w) => String(w.payload.summary)).join('; ')}</p> : null}
        <ActionForm action={requestPartnerLevelAction} resetOnOk>
          <div className="grid-2">
            <SelectField label="Level" name="level" options={[...levels.map((l) => ({ value: String(l.level), label: `Level ${l.level}` })), ...(levels.length < 4 ? [{ value: String(levels.length + 1), label: `Add level ${levels.length + 1}` }] : [])]} required />
            <TextField label="Share (percent, 0 to 50)" name="percent" inputMode="decimal" maxLength={5} required />
          </div>
          <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
          <Submit>Ask to save level</Submit>
        </ActionForm>
      </Card>
    </>
  );
}
