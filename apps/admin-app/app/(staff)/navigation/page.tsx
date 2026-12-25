import type { Metadata } from 'next';
import { Card, Banner, TextField, t } from '@helogen/ui';
import { can, ROLES, PERMISSIONS } from '@helogen/staff';
import { CLIENT_NAV } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { siteConfig } from '@/lib/site-config';
import { GROUPS } from '@/lib/nav';
import { ActionForm, Submit } from '../../components/forms';
import { ConfigHistory } from '../../components/config-history';
import { publishNavFormAction } from '../../site-config-actions';

export const metadata: Metadata = { title: 'Menus' };

// Menus (owner's brief, 2026-12-12): hide, reorder and (staff panel) rename the menu entries that exist, and hide
// staff entries from chosen roles. No entry can be added or pointed elsewhere, and a staff entry never shows to
// someone without the page's permission. Customer menu names are texts in Website content (both languages).
export default async function NavigationPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { staff } = await requireStaff('navigation.manage');
  const q = await searchParams;
  const scope = q.scope === 'admin' ? 'admin' : 'client';
  const svc = await siteConfig();
  if (!svc) return (<><h1>Menus</h1><Card><p className="small">This page needs the database.</p></Card></>);
  const [state, versions] = await Promise.all([svc.editorState('navigation', scope), svc.versions('navigation', scope, 20)]);
  const cfg = state.published;
  const locked = new Set(scope === 'admin' ? ['/', '/approvals', '/navigation'] : ['accounts']);
  const groups = scope === 'admin'
    ? GROUPS.map((g) => ({ id: g.label, name: g.label, items: g.items.map((i) => ({ id: i.href, name: i.label, note: i.perm ? `Needs ${i.perm} (${PERMISSIONS[i.perm].join(', ')})` : 'Every staff member' })) }))
    : CLIENT_NAV.map((g) => ({ id: g.id, name: t('en', g.labelKey!), items: g.items.map((i) => ({ id: i.id, name: t('en', i.labelKey!), note: i.labelKey! })) }));
  return (
    <>
      <h1>Menus</h1>
      <p className="small">Hide or reorder the menu of the {scope === 'client' ? 'trader site' : 'staff panel'}. Lower numbers come first; empty keeps the shipped order. Hiding an entry only removes the link: each page still checks who may open it.</p>
      <div className="row">
        <a className={`h-btn h-btn--${scope === 'client' ? 'primary' : 'secondary'} h-btn--md`} href="/navigation">Trader site</a>
        <a className={`h-btn h-btn--${scope === 'admin' ? 'primary' : 'secondary'} h-btn--md`} href="/navigation?scope=admin">Staff panel</a>
      </div>
      {q.restored ? <Banner tone="success" title="The chosen version is live again." /> : q.failed ? <Banner tone="error" title="That did not work. Reload the page and try again." /> : null}
      <Card title="Menu entries">
        <ActionForm action={publishNavFormAction}>
          <input type="hidden" name="scope" value={scope} />
          <input type="hidden" name="expected" value={state.publishedId ?? ''} />
          <table className="tbl">
            <thead><tr><th>Entry</th><th>Order</th><th>Hidden</th>{scope === 'admin' ? <><th>Name in the menu</th><th>Hide from roles</th></> : <th>Name</th>}</tr></thead>
            <tbody>{groups.map((g) => [
              <tr key={`g:${g.id}`}>
                <td><strong>{g.name}</strong> <span className="small">(group)</span></td>
                <td><input className="h-input" type="number" min={0} max={999} name={`g:${g.id}:order`} defaultValue={cfg.groups[g.id]?.order ?? ''} aria-label={`${g.name} group order`} style={{ inlineSize: 90 }} /></td>
                <td><label className="check nowrap"><input type="checkbox" name={`g:${g.id}:hidden`} defaultChecked={cfg.groups[g.id]?.hidden ?? false} /> <span>Hide group</span></label></td>
                {scope === 'admin' ? <><td /><td /></> : <td />}
              </tr>,
              ...g.items.map((i) => (
                <tr key={`i:${g.id}:${i.id}`}>
                  <td>{i.name}<br /><span className="small">{scope === 'admin' ? <code>{i.id}</code> : null} {i.note}</span></td>
                  <td><input className="h-input" type="number" min={0} max={999} name={`i:${i.id}:order`} defaultValue={cfg.items[i.id]?.order ?? ''} aria-label={`${i.name} order`} style={{ inlineSize: 90 }} /></td>
                  <td>{locked.has(i.id) ? <span className="small">Always shown</span> : <label className="check"><input type="checkbox" name={`i:${i.id}:hidden`} defaultChecked={cfg.items[i.id]?.hidden ?? false} /> <span>Hide</span></label>}</td>
                  {scope === 'admin' ? (
                    <>
                      <td><input className="h-input" type="text" maxLength={40} name={`i:${i.id}:label`} defaultValue={cfg.items[i.id]?.label ?? ''} placeholder={i.name} aria-label={`${i.name} name`} /></td>
                      <td>{locked.has(i.id) ? null : <div className="row">{ROLES.map((r) => <label key={r} className="check"><input type="checkbox" name={`i:${i.id}:hide:${r}`} defaultChecked={cfg.items[i.id]?.hideFor?.includes(r) ?? false} /> <span>{r}</span></label>)}</div>}</td>
                    </>
                  ) : <td>{can(staff, 'content.edit') ? <a href={`/content/edit?key=${encodeURIComponent(i.note)}`}>Edit name →</a> : null}</td>}
                </tr>
              )),
            ])}</tbody>
          </table>
          <TextField label="Note for the history (optional)" name="note" maxLength={200} />
          <div className="row"><Submit>Publish menu</Submit></div>
        </ActionForm>
      </Card>
      <ConfigHistory kind="navigation" scope={scope} versions={versions} canRestore />
    </>
  );
}
