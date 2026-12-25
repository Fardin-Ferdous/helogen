import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, Banner, StatusPill, TextField } from '@helogen/ui';
import { LEGAL_DOCS, legalBlocks } from '@helogen/content';
import { can } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { staffNames } from '@/lib/queries';
import { LEGAL_TONE, LEGAL_LABEL } from '@/lib/legal-ui';
import { ActionForm, Submit } from '../../../components/forms';
import { updateLegalDraftAction, submitLegalAction, reviewLegalAction, publishLegalAction, withdrawLegalAction, createLegalDraftAction } from '../../../legal-actions';

export const metadata: Metadata = { title: 'Legal document' };
const when = (d: Date | null) => (d ? `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '—');

// One version of a legal document: edit (author, while a draft), send for review, approve or send back (a different
// person), publish (admin), withdraw. The text is shown as text, never as HTML.
export default async function LegalVersionPage({ params }: { params: Promise<{ id: string }> }) {
  const { staff } = await requireStaff('legal.edit');
  const { id } = await params;
  const s = (await services())!;
  const v = await s.legal.get(id);
  if (!v) notFound();
  const [all, names] = await Promise.all([s.legal.all(), staffNames(s)]);
  const history = all.filter((x) => x.slug === v.slug && x.locale === v.locale);
  const doc = LEGAL_DOCS.find((d) => d.slug === v.slug)!;
  const mine = v.createdBy === staff.id;
  const name = (x: string | null) => (x ? names.get(x) ?? '—' : '—');
  const canNewVersion = !history.some((x) => x.status === 'draft' || x.status === 'in_review' || x.status === 'approved');

  return (
    <>
      <p className="small"><a href="/legal">← Legal documents</a></p>
      <h1>{doc.title} · v{v.version} ({v.locale === 'en' ? 'English' : 'Bangla'})</h1>
      <p><StatusPill tone={LEGAL_TONE[v.status]}>{LEGAL_LABEL[v.status]}</StatusPill></p>
      {v.reviewNote ? <Banner tone="info" title="Note">{v.reviewNote}</Banner> : null}

      {v.status === 'draft' && mine ? (
        <Card title="Edit the draft">
          <ActionForm action={updateLegalDraftAction}>
            <input type="hidden" name="id" value={v.id} />
            <div className="grid-2">
              <TextField label="Title" name="title" defaultValue={v.title} maxLength={120} required />
              <TextField label="Jurisdiction" name="jurisdiction" defaultValue={v.jurisdiction} maxLength={120} required />
              <TextField label="Effective date" name="effectiveOn" defaultValue={v.effectiveOn} maxLength={10} required hint="YYYY-MM-DD" />
              <TextField label="What changed" name="changeNote" defaultValue={v.changeNote ?? ''} maxLength={500} />
            </div>
            <label className="h-field"><span className="h-field__label">Text</span>
              <textarea className="h-input h-textarea" name="body" rows={18} maxLength={100000} defaultValue={v.body} required aria-label="Text" /></label>
            <Submit>Save draft</Submit>
          </ActionForm>
          <ActionForm action={submitLegalAction} className="inline-form">
            <input type="hidden" name="id" value={v.id} />
            <Submit variant="secondary">Send for review</Submit>
          </ActionForm>
        </Card>
      ) : null}
      {v.status === 'draft' && !mine ? <p className="small">Only {name(v.createdBy)} (the author) can change this draft.</p> : null}

      {v.status === 'in_review' ? (
        can(staff, 'legal.approve') ? (
            <Card title="Review">
              <ActionForm action={reviewLegalAction}>
                <input type="hidden" name="id" value={v.id} />
                <TextField label="Note" name="note" maxLength={500} hint="Needed when you send it back" />
                <div className="inline-form">
                  <Submit name="decision" value="approve">Approve text</Submit>
                  <Submit name="decision" value="return" variant="secondary">Send back</Submit>
                </div>
              </ActionForm>
            </Card>
          ) : mine ? <Banner tone="info" title="Waiting for review">An admin must approve your text.</Banner> : null
      ) : null}

      {v.status === 'approved' && can(staff, 'legal.publish') ? (
        <Card title="Publish">
          <p className="small">Customers see this version at once. {history.some((x) => x.status === 'published') ? 'The version live now is kept in the history as replaced.' : ''}</p>
          <ActionForm action={publishLegalAction} className="inline-form">
            <input type="hidden" name="id" value={v.id} />
            <Submit>Publish version</Submit>
          </ActionForm>
        </Card>
      ) : null}

      {(v.status === 'draft' && mine) || ((v.status === 'approved' || v.status === 'published') && can(staff, 'legal.publish')) ? (
        <Card title="Withdraw">
          <ActionForm action={withdrawLegalAction} className="inline-form">
            <input type="hidden" name="id" value={v.id} />
            <TextField label="Reason" name="reason" maxLength={500} required />
            <Submit variant="danger">{v.status === 'published' ? 'Take it off the site' : 'Withdraw version'}</Submit>
          </ActionForm>
        </Card>
      ) : null}

      {(v.status === 'published' || v.status === 'superseded') && canNewVersion ? (
        <Card title="Change this text">
          <p className="small">A published text never changes. Start a new version from this one.</p>
          <ActionForm action={createLegalDraftAction}>
            <input type="hidden" name="slug" value={v.slug} />
            <input type="hidden" name="locale" value={v.locale} />
            <input type="hidden" name="title" value={v.title} />
            <input type="hidden" name="jurisdiction" value={v.jurisdiction} />
            <input type="hidden" name="effectiveOn" value={v.effectiveOn} />
            <input type="hidden" name="body" value={v.body} />
            <TextField label="What will change" name="changeNote" maxLength={500} />
            <Submit variant="secondary">Start a new version</Submit>
          </ActionForm>
        </Card>
      ) : null}

      <Card title="Text">
        <p className="small">{v.title} · {v.jurisdiction} · effective {v.effectiveOn}{v.changeNote ? ` · ${v.changeNote}` : ''}</p>
        <div className="stack">
          {legalBlocks(v.body).map((b, i) => b.kind === 'ul' ? <ul key={i}>{b.items.map((x, j) => <li key={j}>{x}</li>)}</ul>
            : b.kind === 'h2' ? <h2 key={i}>{b.text}</h2> : b.kind === 'h3' ? <h3 key={i}>{b.text}</h3> : <p key={i} style={{ whiteSpace: 'pre-line' }}>{b.text}</p>)}
        </div>
      </Card>

      <Card title="Who did what">
        <table className="tbl"><tbody>
          <tr><td>Written by</td><td className="small nowrap">{name(v.createdBy)} · {when(v.createdAt)}</td></tr>
          <tr><td>Sent for review</td><td className="small nowrap">{when(v.submittedAt)}</td></tr>
          <tr><td>Reviewed by</td><td className="small nowrap">{name(v.reviewedBy)} · {when(v.reviewedAt)}</td></tr>
          <tr><td>Published by</td><td className="small nowrap">{name(v.publishedBy)} · {when(v.publishedAt)}</td></tr>
          <tr><td>Ended</td><td className="small nowrap">{when(v.endedAt)}</td></tr>
        </tbody></table>
      </Card>

      <Card title="All versions">
        <table className="tbl">
          <thead><tr><th>Version</th><th>Status</th><th>Effective</th><th>Author</th><th>Published</th></tr></thead>
          <tbody>{history.map((x) => (
            <tr key={x.id}><td><a href={`/legal/${x.id}`}>v{x.version}</a>{x.id === v.id ? ' (this one)' : ''}</td><td><StatusPill tone={LEGAL_TONE[x.status]}>{LEGAL_LABEL[x.status]}</StatusPill></td>
              <td className="small nowrap">{x.effectiveOn}</td><td className="small nowrap">{name(x.createdBy)}</td><td className="small nowrap">{when(x.publishedAt)}</td></tr>
          ))}</tbody>
        </table>
      </Card>
    </>
  );
}
