import type { Metadata } from 'next';
import { Card, Banner, StatusPill, TextField, SelectField } from '@helogen/ui';
import { PLATFORMS, type CatalogType } from '@helogen/accounts';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames, money } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { requestAccountTypeAction } from '../../trading-actions';
import { FocusHere } from '../../components/focus-here';

export const metadata: Metadata = { title: 'Account types' };
const dec = (m: number) => `${Math.floor(m / 100)}.${String(m % 100).padStart(2, '0')}`;
const PLATFORM_NAME: Record<string, string> = { helogen: 'Helogen Terminal', mt5: 'MetaTrader 5' };

function TypeForm({ t }: { t: CatalogType | null }) {
  return (
    <ActionForm action={requestAccountTypeAction} resetOnOk={!t}>
      <input type="hidden" name="isNew" value={t ? 'false' : 'true'} />
      {t ? <input type="hidden" name="id" value={t.id} /> : null}
      <div className="grid-2">
        {t ? null : <TextField label="Code (cannot change later)" name="id" maxLength={31} required hint="Small letters, e.g. vip" />}
        <TextField label="Name customers see" name="name" defaultValue={t?.name ?? ''} maxLength={40} required />
        <TextField label="One-line summary" name="summary" defaultValue={t?.summary ?? ''} maxLength={140} required />
        <TextField label="Best for" name="bestFor" defaultValue={t?.bestFor ?? ''} maxLength={60} required />
        <SelectField label="Group" name="group" defaultValue={t?.group ?? 'standard'} options={[{ value: 'standard', label: 'Standard' }, { value: 'professional', label: 'Professional' }]} />
        <TextField label="Spread shown, from (pips)" name="spreadFromPips" defaultValue={t?.spreadFromPips ?? '0.2'} maxLength={6} inputMode="decimal" numeric required />
        <TextField label="Spread charged (% of market spread)" name="spreadPercent" defaultValue={String(t?.spreadPercent ?? 100)} maxLength={3} inputMode="numeric" numeric required hint="100 = as quoted, 0 = raw" />
        <TextField label="Commission per lot per side" name="commission" defaultValue={dec(t?.commissionPerLotCents ?? 0)} maxLength={10} inputMode="decimal" numeric required hint="In the account currency, e.g. 3.50" />
        <TextField label="Minimum first deposit (USD)" name="minDeposit" defaultValue={dec(t?.minDepositCents ?? 1000)} maxLength={12} inputMode="decimal" numeric required />
        <TextField label="Maximum leverage (1:N)" name="maxLeverage" defaultValue={String(t?.maxLeverage ?? 500)} maxLength={4} inputMode="numeric" numeric required />
        <TextField label="Leverage choices" name="leverageOptions" defaultValue={(t?.leverageOptions ?? [50, 100, 200, 500]).join(', ')} maxLength={200} required hint="Comma separated, each up to the maximum" />
        <TextField label="Margin call (%)" name="marginCallPercent" defaultValue={String(t?.marginCallPercent ?? 60)} maxLength={4} inputMode="numeric" numeric required />
        <TextField label="Stop out (%)" name="stopOutPercent" defaultValue={String(t?.stopOutPercent ?? 0)} maxLength={4} inputMode="numeric" numeric required hint="Below the margin call" />
        <TextField label="Currencies" name="currencies" defaultValue={(t?.currencies ?? ['USD']).join(', ')} maxLength={100} required hint="3-letter codes, comma separated" />
        <TextField label="Order in the list" name="sortOrder" defaultValue={String(t?.sortOrder ?? 60)} maxLength={4} inputMode="numeric" numeric required />
      </div>
      <fieldset className="row">
        <legend className="small">Platforms</legend>
        {PLATFORMS.map((p) => <label key={p} className="row"><input type="checkbox" name="platforms" value={p} defaultChecked={t ? t.platforms.includes(p) : true} /> {PLATFORM_NAME[p]}</label>)}
      </fieldset>
      <fieldset className="row">
        <legend className="small">Who can open it</legend>
        {(['real', 'demo'] as const).map((k) => <label key={k} className="row"><input type="checkbox" name="kinds" value={k} defaultChecked={!t?.kinds || t.kinds.includes(k)} /> {k === 'real' ? 'Real' : 'Demo'}</label>)}
      </fieldset>
      <fieldset className="row">
        <legend className="small">Options</legend>
        <label className="row"><input type="checkbox" name="enabled" defaultChecked={t?.enabled ?? true} /> On (customers can open it)</label>
        <label className="row"><input type="checkbox" name="recommended" defaultChecked={Boolean(t?.recommended)} /> Recommended</label>
        <label className="row"><input type="checkbox" name="commissionFrom" defaultChecked={Boolean(t?.commissionFrom)} /> Commission shown as &quot;from&quot;</label>
        <label className="row"><input type="checkbox" name="cent" defaultChecked={Boolean(t?.cent)} disabled={Boolean(t)} /> Cent account{t ? ' (fixed)' : ''}</label>
        {t?.cent ? <input type="hidden" name="cent" value="on" /> : null}
      </fieldset>
      <TextField label="Reason (the approver sees it)" name="reason" maxLength={500} required />
      <Submit>{t ? 'Ask to save changes' : 'Ask to add account type'}</Submit>
    </ActionForm>
  );
}

// Account types customers open (Standard, Pro, ...). Spread, commission, minimum deposit, leverage and stop levels
// come from here for every new trade. Every change needs an admin's approval; the full change log is kept.
export default async function AccountTypes({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('pricing.edit');
  const s = (await services())!;
  const q = await searchParams;
  await s.accountTypes.refresh();
  const list = s.accountTypes.all();
  const editing = typeof q.edit === 'string' ? list.find((t) => t.id === q.edit) ?? null : null;
  const [requests, names, history] = await Promise.all([s.staff.requests('pending'), staffNames(s), editing ? s.accountTypes.history(editing.id, 10) : Promise.resolve([])]);
  const waiting = requests.filter((r) => r.kind === 'trading_settings' && r.payload.section === 'account_types');
  return (
    <>
      <h1>Account types</h1>
      <p className="small">Every change needs an admin&apos;s approval on the Approvals page. New trades use the new values within 15 seconds of approval. Open trades keep the price they opened at.</p>
      {waiting.length ? (
        <Banner tone="info" title={`${waiting.length} change(s) waiting for an admin`}>
          {waiting.map((r) => <p key={r.id} className="small">{String(r.payload.summary)} · asked by {names.get(r.requestedBy) ?? '—'}. <a href="/approvals">Approvals →</a></p>)}
        </Banner>
      ) : null}
      <Card title={`Types (${list.length})`}>
        <table className="tbl">
          <thead><tr><th>Type</th><th>Spread</th><th>Commission / lot</th><th>Min deposit</th><th>Leverage</th><th>Margin call / stop out</th><th>State</th><th /></tr></thead>
          <tbody>{list.map((t) => (
            <tr key={t.id}>
              <td><strong>{t.name}</strong><div className="small">{t.id} · {t.group}{t.cent ? ' · cent' : ''}{t.kinds ? ` · ${t.kinds.join('/')} only` : ''}</div></td>
              <td className="small num">from {t.spreadFromPips} pips<br />{t.spreadPercent}% of market</td>
              <td className="small num">{t.commissionPerLotCents ? `${t.commissionFrom ? 'from ' : ''}${dec(t.commissionPerLotCents)}` : 'None'}</td>
              <td className="small num">{money(BigInt(t.minDepositCents), 'USD')}</td>
              <td className="small num">up to 1:{t.maxLeverage}</td>
              <td className="small num">{t.marginCallPercent}% / {t.stopOutPercent}%</td>
              <td><StatusPill tone={t.enabled ? 'success' : 'neutral'}>{t.enabled ? 'On' : 'Off'}</StatusPill></td>
              <td><a className="small" href={`/account-types?edit=${t.id}`}>Edit</a></td>
            </tr>
          ))}</tbody>
        </table>
      </Card>
      <Card title={editing ? `Edit ${editing.name}` : 'Add an account type'}>{editing ? <FocusHere /> : null}
        {editing ? <p className="small"><a href="/account-types">Cancel edit</a></p> : null}
        <TypeForm key={editing?.id ?? 'new'} t={editing} />
      </Card>
      {editing ? (
        <Card title="Change log">
          {!history.length ? <p className="small">No changes since the values moved into the database.</p> : (
            <table className="tbl">
              <thead><tr><th>When (UTC)</th><th>Spread %</th><th>Commission</th><th>Min deposit</th><th>Max leverage</th><th>On</th></tr></thead>
              <tbody>{history.map((h, i) => (
                <tr key={i}>
                  <td className="small nowrap">{h.at.toISOString().slice(0, 16).replace('T', ' ')}</td>
                  <td className="small num">{String(h.new.spread_percent)}</td>
                  <td className="small num">{dec(Number(h.new.commission_per_lot_minor))}</td>
                  <td className="small num">{dec(Number(h.new.min_deposit_minor))}</td>
                  <td className="small num">1:{String(h.new.max_leverage)}</td>
                  <td className="small">{h.new.enabled ? 'Yes' : 'No'}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      ) : null}
    </>
  );
}
