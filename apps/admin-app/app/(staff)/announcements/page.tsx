import type { Metadata } from 'next';
import { Card, Banner, TextField, SelectField } from '@helogen/ui';
import { MAX_BANNERS, type Announcement } from '@helogen/content';
import { requireStaff } from '@/lib/session';
import { siteConfig } from '@/lib/site-config';
import { ActionForm, Submit } from '../../components/forms';
import { ConfigHistory } from '../../components/config-history';
import { publishBannersFormAction } from '../../site-config-actions';

export const metadata: Metadata = { title: 'Announcements' };

// Announcements (owner's brief, 2026-12-12): up to five short notices shown under the top bar of the trader site or
// the staff panel, with an optional start and end time and a link to a page of the same site. Plain text only.
const local = (iso?: string) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

export default async function AnnouncementsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireStaff('banners.manage');
  const q = await searchParams;
  const svc = await siteConfig();
  if (!svc) return (<><h1>Announcements</h1><Card><p className="small">This page needs the database.</p></Card></>);
  const [state, versions] = await Promise.all([svc.editorState('banners', 'all'), svc.versions('banners', 'all', 20)]);
  const rows: (Announcement | null)[] = [...state.published.items, ...(state.published.items.length < MAX_BANNERS ? [null] : [])];
  return (
    <>
      <h1>Announcements</h1>
      <p className="small">Short notices under the top bar. Up to {MAX_BANNERS}. Times are this server&apos;s local time. Links go to a page of the same site, like /support.</p>
      {q.restored ? <Banner tone="success" title="The chosen version is live again." /> : q.failed ? <Banner tone="error" title="That did not work. Reload the page and try again." /> : null}
      <ActionForm action={publishBannersFormAction}>
        <input type="hidden" name="expected" value={state.publishedId ?? ''} />
        {rows.map((b, n) => (
          <Card key={b?.id ?? 'new'} title={b ? `Announcement ${n + 1}` : 'New announcement'}>
            <input type="hidden" name={`b${n}:id`} value={b?.id ?? ''} />
            <div className="grid-2">
              <TextField label="Text (English)" name={`b${n}:en`} maxLength={200} defaultValue={b?.text.en ?? ''} />
              <TextField label="Text (Bangla, optional)" name={`b${n}:bn`} maxLength={200} defaultValue={b?.text.bn ?? ''} />
              <SelectField label="Show to" name={`b${n}:audience`} defaultValue={b?.audience ?? 'client'} options={[{ value: 'client', label: 'Customers (trader site)' }, { value: 'staff', label: 'Staff (staff panel)' }]} />
              <SelectField label="Style" name={`b${n}:tone`} defaultValue={b?.tone ?? 'info'} options={[{ value: 'info', label: 'Information' }, { value: 'pending', label: 'Important' }, { value: 'success', label: 'Good news' }]} />
              <TextField label="Link (optional)" name={`b${n}:href`} maxLength={120} defaultValue={b?.href ?? ''} placeholder="/support" />
              <TextField label="Starts (optional)" name={`b${n}:startsAt`} type="datetime-local" defaultValue={local(b?.startsAt)} />
              <TextField label="Ends (optional)" name={`b${n}:endsAt`} type="datetime-local" defaultValue={local(b?.endsAt)} />
            </div>
            <div className="row" style={{ marginBlockStart: 12 }}>
              <label className="check"><input type="checkbox" name={`b${n}:on`} defaultChecked={b ? b.on : true} /> <span>Show</span></label>
              {b ? <label className="check"><input type="checkbox" name={`b${n}:remove`} /> <span>Remove</span></label> : null}
            </div>
          </Card>
        ))}
        <Card>
          <div className="stack">
            <TextField label="Note for the history (optional)" name="note" maxLength={200} />
            <div className="row"><Submit>Publish announcements</Submit></div>
          </div>
        </Card>
      </ActionForm>
      <ConfigHistory kind="banners" scope="all" versions={versions} canRestore />
    </>
  );
}
