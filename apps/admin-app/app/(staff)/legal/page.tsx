import type { Metadata } from 'next';
import { Card, Banner, StatusPill, TextField, SelectField } from '@helogen/ui';
import { LEGAL_DOCS, type LegalVersion } from '@helogen/content';
import { LEGAL_TONE, LEGAL_LABEL } from '@/lib/legal-ui';
import { can } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { ActionForm, Submit } from '../../components/forms';
import { createLegalDraftAction } from '../../legal-actions';

export const metadata: Metadata = { title: 'Legal documents' };
const when = (d: Date) => d.toISOString().slice(0, 10);

// Legal documents (owner's final brief, 2026-12-12): the texts customers agree to. Written by admin or compliance,
// approved by an admin, published by an admin. The wording must come from the company's lawyer.
export default async function Legal() {
  const { staff } = await requireStaff('legal.edit');
  const s = (await services())!;
  const [all, names] = await Promise.all([s.legal.all(), staffNames(s)]);
  const of = (slug: string, locale: string) => all.filter((v) => v.slug === slug && v.locale === locale);
  const cell = (list: LegalVersion[]) => {
    const live = list.find((v) => v.status === 'published');
    const open = list.find((v) => v.status === 'draft' || v.status === 'in_review' || v.status === 'approved');
    if (!live && !open) return <span className="small">Not written</span>;
    return (
      <div className="stack">
        {live ? <span><StatusPill tone="success">Published v{live.version}</StatusPill> <a className="small" href={`/legal/${live.id}`}>Open</a></span> : <StatusPill tone="error">Not published</StatusPill>}
        {open ? <span className="small"><a href={`/legal/${open.id}`}>v{open.version}: {LEGAL_LABEL[open.status]}</a>{open.status === 'in_review' && can(staff, 'legal.approve') ? ' · waiting for you' : ''}</span> : null}
      </div>
    );
  };
  const missing = LEGAL_DOCS.filter((d) => d.at.length && !of(d.slug, 'en').some((v) => v.status === 'published'));
  return (
    <>
      <h1>Legal documents</h1>
      <p className="small">Customers agree to these at sign-up. Paste the final text from your lawyer. An admin approves it and publishes it. Published texts never change: a change is a new version.</p>
      {missing.length ? <Banner tone="error" title={`${missing.length} customer document(s) not published`}><p className="small">{missing.map((d) => d.title).join(', ')}. Until then the customer site says the document is being prepared.</p></Banner> : null}
      <Card title="Documents">
        <table className="tbl">
          <thead><tr><th>Document</th><th>English</th><th>Bangla</th><th>Customer page</th></tr></thead>
          <tbody>{LEGAL_DOCS.map((d) => (
            <tr key={d.slug}>
              <td><strong>{d.title}</strong><div className="small">{d.at.length ? `Needed for: ${d.at.join(', ')}` : 'Optional'}</div></td>
              <td>{cell(of(d.slug, 'en'))}</td>
              <td>{cell(of(d.slug, 'bn'))}</td>
              <td className="small"><code>/legal/{d.slug}</code></td>
            </tr>
          ))}</tbody>
        </table>
      </Card>
      <Card title="Start a new version">
        <ActionForm action={createLegalDraftAction}>
          <div className="grid-2">
            <SelectField label="Document" name="slug" options={LEGAL_DOCS.map((d) => ({ value: d.slug, label: d.title }))} />
            <SelectField label="Language" name="locale" options={[{ value: 'en', label: 'English' }, { value: 'bn', label: 'Bangla' }]} />
            <TextField label="Title" name="title" maxLength={120} required hint="As customers will see it" />
            <TextField label="Jurisdiction" name="jurisdiction" maxLength={120} required hint="The law that applies, for example Bangladesh" />
            <TextField label="Effective date" name="effectiveOn" maxLength={10} required hint="YYYY-MM-DD" />
            <TextField label="What changed" name="changeNote" maxLength={500} hint="Optional, for the history" />
          </div>
          <label className="h-field"><span className="h-field__label">Text</span>
            <textarea className="h-input h-textarea" name="body" rows={14} maxLength={100000} required aria-label="Text" aria-describedby="legal-body-hint" />
            <span id="legal-body-hint" className="h-field__hint"># starts a heading, - starts a list item, a blank line starts a new paragraph.</span></label>
          <Submit>Save draft</Submit>
        </ActionForm>
      </Card>
      <Card title="Recent changes">
        {all.length ? (
          <table className="tbl">
            <thead><tr><th>Document</th><th>Version</th><th>Status</th><th>Author</th><th>Reviewer</th><th>Updated</th></tr></thead>
            <tbody>{[...all].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, 20).map((v) => (
              <tr key={v.id}><td><a href={`/legal/${v.id}`}>{v.title}</a> <span className="small">({v.locale})</span></td><td className="num">v{v.version}</td>
                <td><StatusPill tone={LEGAL_TONE[v.status]}>{LEGAL_LABEL[v.status]}</StatusPill></td><td className="small">{names.get(v.createdBy) ?? '—'}</td>
                <td className="small nowrap">{v.reviewedBy ? names.get(v.reviewedBy) ?? '—' : '—'}</td><td className="small nowrap">{when(v.updatedAt)}</td></tr>
            ))}</tbody>
          </table>
        ) : <p className="small">No versions yet.</p>}
      </Card>
    </>
  );
}
