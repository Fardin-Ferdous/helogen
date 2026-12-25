import type { Metadata } from 'next';
import { Card, Banner, TextField } from '@helogen/ui';
import { TRADER_FEATURES, TRADER_METHODS, TRADER_LOCKED } from '@helogen/content';
import { requireStaff } from '@/lib/session';
import { siteConfig } from '@/lib/site-config';
import { ActionForm, Submit } from '../../components/forms';
import { ConfigHistory } from '../../components/config-history';
import { publishTraderFormAction } from '../../site-config-actions';

export const metadata: Metadata = { title: 'Trader section' };

// Trader section (owner, 2026-12-13): turn trader-dashboard features on or off and edit what the Deposit and
// Withdrawal cards say, published like Website settings (version history, restore). The customer site follows
// within seconds. Real trading, web trading and client-to-client transfers are NOT here (developer-controlled).
// Related controls stay on their own pages: Markets & prices, Design Studio, Menus, Announcements, withdrawal
// limits and fees, payment routing, crypto assets, contract specifications, API integrations.
const GROUPS = ['Site', 'Look', 'Dashboard', 'Accounts', 'Markets', 'Payments', 'Trading', 'Terminal', 'Partners'] as const;
const RELATED = [
  ['/markets', 'Markets & prices'], ['/specs', 'Contract specifications'], ['/account-types', 'Account types'], ['/design', 'Design Studio (colours)'],
  ['/navigation', 'Menus'], ['/announcements', 'Announcements'], ['/routing', 'Payment routing'], ['/wallet', 'Company wallet'],
  ['/crypto-assets', 'Crypto assets'], ['/withdrawal-limits', 'Withdrawal limits'], ['/withdrawal-fees', 'Withdrawal fees'], ['/integrations', 'API integrations'],
] as const;

export default async function TraderSectionPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('settings.manage');
  const q = await searchParams;
  const svc = await siteConfig();
  if (!svc) return (<><h1>Trader section</h1><Card><p className="small">This page needs the database.</p></Card></>);
  const [state, versions] = await Promise.all([svc.editorState('trader', 'client'), svc.versions('trader', 'client', 20)]);
  const s = state.published;
  return (
    <>
      <h1>Trader section</h1>
      <p className="small">Turn trader dashboard features on or off and edit the Deposit and Withdrawal cards. Changes show for customers within seconds.</p>
      {q.restored ? <Banner tone="success" title="The chosen version is live again." /> : q.failed ? <Banner tone="error" title="That did not work. Reload the page and try again." /> : null}
      <Card title="More trader controls">
        <p className="small">These parts have their own pages.</p>
        <div className="row">{RELATED.map(([href, label]) => <a key={href} className="h-btn h-btn--secondary h-btn--md" href={href}>{label}</a>)}</div>
      </Card>
      <ActionForm action={publishTraderFormAction}>
        <input type="hidden" name="expected" value={state.publishedId ?? ''} />
        {GROUPS.map((g) => (
          <Card key={g} title={`Features: ${g}`}>
            <table className="tbl">
              <thead><tr><th>Feature</th><th>What it does</th><th>Setting</th></tr></thead>
              <tbody>{TRADER_FEATURES.filter((f) => f.group === g).map((f) => {
                const v = s.features[f.key];
                return (
                  <tr key={f.key}>
                    <td>{f.label}</td>
                    <td className="small">{f.help}</td>
                    <td>
                      <select className="h-input" name={`f:${f.key}`} defaultValue={v === true ? 'on' : v === false ? 'off' : ''} aria-label={`${f.label} setting`} style={{ inlineSize: 170 }}>
                        <option value="">Default</option><option value="on">On</option><option value="off">Off</option>
                      </select>
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </Card>
        ))}
        <Card title="Deposit and Withdrawal cards">
          <p className="small">Empty keeps the shipped text. Limits here are what the card shows; the real limits are on the withdrawal limits and payment pages. Lower order numbers come first.</p>
          <div className="h-table-wrap" tabIndex={0} role="region" aria-label="Payment method cards">
            <table className="tbl">
              <thead><tr><th>Method</th><th>Name on card</th><th>Processing time</th><th>Fee</th><th>Min USD</th><th>Max USD</th><th>Order</th><th>Hidden</th></tr></thead>
              <tbody>{TRADER_METHODS.map((m) => {
                const e = s.methods[m.id] ?? {};
                const p = `m:${m.id}:`;
                return (
                  <tr key={m.id}>
                    <td>{m.name}</td>
                    <td><input className="h-input" name={`${p}name`} maxLength={40} defaultValue={e.name ?? ''} placeholder={m.name} aria-label={`${m.name} name`} /></td>
                    <td><input className="h-input" name={`${p}time`} maxLength={40} defaultValue={e.time ?? ''} placeholder="Instant - 15 minutes" aria-label={`${m.name} processing time`} /></td>
                    <td><input className="h-input" name={`${p}fee`} maxLength={20} defaultValue={e.fee ?? ''} placeholder="0%" aria-label={`${m.name} fee`} style={{ inlineSize: 90 }} /></td>
                    <td><input className="h-input" name={`${p}min`} inputMode="numeric" maxLength={9} defaultValue={e.min ?? ''} aria-label={`${m.name} lowest`} style={{ inlineSize: 110 }} /></td>
                    <td><input className="h-input" name={`${p}max`} inputMode="numeric" maxLength={9} defaultValue={e.max ?? ''} aria-label={`${m.name} highest`} style={{ inlineSize: 120 }} /></td>
                    <td><input className="h-input" type="number" min={0} max={999} name={`${p}order`} defaultValue={e.order ?? ''} aria-label={`${m.name} order`} style={{ inlineSize: 90 }} /></td>
                    <td><label className="check"><input type="checkbox" name={`${p}hidden`} defaultChecked={!!e.hidden} /> <span>Hide</span></label></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </Card>
        <Card>
          <div className="stack">
            <p className="small">Not changeable here (developer-controlled): {TRADER_LOCKED.join(', ')}.</p>
            <TextField label="Note for the history (optional)" name="note" maxLength={200} />
            <div className="row"><Submit>Publish trader section</Submit></div>
          </div>
        </Card>
      </ActionForm>
      <ConfigHistory kind="trader" scope="client" versions={versions} canRestore />
    </>
  );
}
