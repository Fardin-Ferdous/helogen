import type { Metadata } from 'next';
import { Card, StatusPill, TextField } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../components/forms';
import { addMaterialAction, archiveMaterialAction } from '../../support-actions';

export const metadata: Metadata = { title: 'Materials' };
const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

// Partner materials (Step 21): banners and ad texts partners download from their Marketing tab. Archive, never delete.
export default async function Materials() {
  await requireStaff('partners.manage');
  const s = (await services())!;
  const list = await s.marketing.assets({ activeOnly: false });
  return (
    <>
      <h1>Materials</h1>
      <p className="small">Banners and ad texts for partners. Active ones show in each partner&apos;s Marketing tab. Every change is in the audit log.</p>
      <Card title="Add a banner">
        <ActionForm action={addMaterialAction} resetOnOk>
          <input type="hidden" name="kind" value="banner" />
          <div className="grid-2">
            <TextField label="Title" name="title" maxLength={80} required />
            <TextField label="Image (PNG, JPEG or WebP, under 900 KB)" name="file" type="file" accept="image/png,image/jpeg,image/webp" required />
          </div>
          <Submit>Add banner</Submit>
        </ActionForm>
      </Card>
      <Card title="Add an ad text">
        <ActionForm action={addMaterialAction} resetOnOk>
          <input type="hidden" name="kind" value="text" />
          <TextField label="Title" name="title" maxLength={80} required />
          <label className="h-field"><span className="h-field__label">Text (no links or HTML needed; partners add their own link)</span>
            <textarea className="h-input h-textarea" name="body" rows={4} maxLength={2000} aria-label="Text" required /></label>
          <Submit>Add text</Submit>
        </ActionForm>
      </Card>
      <Card title="All materials">
        {!list.length ? <p className="small">No materials yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Title</th><th>Kind</th><th>Details</th><th>Added</th><th>Status</th><th></th></tr></thead>
            <tbody>{list.map((a) => (
              <tr key={a.id}>
                <td>{a.title}</td>
                <td>{a.kind === 'banner' ? 'Banner' : 'Text'}</td>
                <td className="small" style={{ maxInlineSize: 360, whiteSpace: 'pre-wrap' }}>{a.kind === 'banner' ? <>{a.width} × {a.height}, {Math.ceil((a.bytes ?? 0) / 1024)} KB · <a href={`/api/materials/${a.id}`}>Download</a></> : a.body}</td>
                <td className="small nowrap">{when(a.createdAt)}</td>
                <td><StatusPill tone={a.status === 'active' ? 'success' : 'neutral'}>{a.status}</StatusPill></td>
                <td>{a.status === 'active' ? (
                  <ActionForm action={archiveMaterialAction}><input type="hidden" name="id" value={a.id} /><Submit variant="secondary">Archive</Submit></ActionForm>
                ) : null}</td>
              </tr>))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
