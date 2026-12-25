import type { Metadata } from 'next';
import { Card, Banner, TextField } from '@helogen/ui';
import { HOME_SECTIONS } from '@helogen/content';
import { requireStaff } from '@/lib/session';
import { siteConfig } from '@/lib/site-config';
import { ActionForm, Submit } from '../../components/forms';
import { ConfigHistory } from '../../components/config-history';
import { publishSettingsFormAction } from '../../site-config-actions';

export const metadata: Metadata = { title: 'Website settings' };

// Website settings (owner's brief, 2026-12-12): contact details shown in the home page footer, and which home page
// sections show and in what order. Brand names and every text are in Website content; the look is in Design Studio.
// Real trading and customer-to-customer transfers are NOT here: they stay developer-controlled server settings.
export default async function SiteSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('settings.manage');
  const q = await searchParams;
  const svc = await siteConfig();
  if (!svc) return (<><h1>Website settings</h1><Card><p className="small">This page needs the database.</p></Card></>);
  const [state, versions] = await Promise.all([svc.editorState('settings', 'all'), svc.versions('settings', 'all', 20)]);
  const s = state.published;
  const pos = (id: string) => { const i = s.home.order.indexOf(id as never); return i < 0 ? '' : i + 1; };
  return (
    <>
      <h1>Website settings</h1>
      <p className="small">Contact details and the home page sections. Texts and the brand name are in Website content, the look in Design Studio.</p>
      {q.restored ? <Banner tone="success" title="The chosen version is live again." /> : q.failed ? <Banner tone="error" title="That did not work. Reload the page and try again." /> : null}
      <ActionForm action={publishSettingsFormAction}>
        <input type="hidden" name="expected" value={state.publishedId ?? ''} />
        <Card title="Contact details">
          <p className="small">Shown in the home page footer once filled in. Leave empty to hide.</p>
          <div className="grid-2">
            <TextField label="Support email" name="email" type="email" maxLength={120} defaultValue={s.contact.email ?? ''} />
            <TextField label="Support phone" name="phone" type="tel" maxLength={24} defaultValue={s.contact.phone ?? ''} placeholder="+880 1712 345678" />
            <TextField label="Address" name="address" maxLength={160} defaultValue={s.contact.address ?? ''} />
            <TextField label="Opening hours" name="hours" maxLength={80} defaultValue={s.contact.hours ?? ''} placeholder="Sun–Thu, 9:00–18:00" />
          </div>
        </Card>
        <Card title="Home page sections">
          <p className="small">The top section always shows. Lower numbers come first; empty keeps the shipped order.</p>
          <table className="tbl">
            <thead><tr><th>Section</th><th>Order</th><th>Hidden</th></tr></thead>
            <tbody>{HOME_SECTIONS.map((h) => (
              <tr key={h.id}>
                <td>{h.label}</td>
                <td><input className="h-input" type="number" min={0} max={999} name={`home:${h.id}:order`} defaultValue={pos(h.id)} aria-label={`${h.label} order`} style={{ inlineSize: 90 }} /></td>
                <td><label className="check"><input type="checkbox" name={`home:${h.id}:hidden`} defaultChecked={s.home.hidden.includes(h.id)} /> <span>Hide</span></label></td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
        <Card>
          <div className="stack">
            <TextField label="Note for the history (optional)" name="note" maxLength={200} />
            <div className="row"><Submit>Publish settings</Submit></div>
          </div>
        </Card>
      </ActionForm>
      <ConfigHistory kind="settings" scope="all" versions={versions} canRestore />
    </>
  );
}
