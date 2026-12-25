import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, TextField } from '@helogen/ui';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { ActionForm, Submit } from '../../../components/forms';
import { decideNidAction } from '../../../kyc-actions';

export const metadata: Metadata = { title: 'NID check' };

export default async function NidCheck({ params }: { params: Promise<{ id: string }> }) {
  const { staff } = await requireStaff('kyc.documents');
  const s = (await services())!;
  const { id } = await params;
  const c = await s.kyc.identityCheck(id);
  if (!c) notFound();
  await s.staff.audit(staff.id, 'kyc.nid_opened', id, { customer: c.submission.userId });
  const open = c.submission.status === 'pending';
  return (
    <>
      <a className="small" href="/verifications">← Verifications</a>
      <h1>NID check</h1>
      <div className="grid-2">
        <Card title="Customer profile">
          <dl className="kv">
            <dt>Name in profile</dt><dd><strong>{c.profileName ?? '—'}</strong></dd>
            <dt>Date of birth</dt><dd>{c.dateOfBirth ?? '—'}</dd>
            <dt>Nationality</dt><dd>{c.nationality ?? '—'}</dd>
            <dt>Status</dt><dd>{c.submission.status}</dd>
            <dt>Customer</dt><dd><a href={`/customers/${c.submission.userId}`}>Open customer →</a></dd>
          </dl>
        </Card>
        <Card title="How to check">
          <ol className="small">
            <li>The photos are a real NID, not a screenshot or a copy of a copy; all corners visible.</li>
            <li>Type the name EXACTLY as printed on the card. It must match the profile name (letter case does not matter).</li>
            <li>Type the NID number (10, 13 or 17 digits). It is stored only as a code, and one NID can belong to one customer only.</li>
            <li>Date of birth on the card matches the profile. If anything is wrong, reject with a clear reason.</li>
          </ol>
        </Card>
      </div>
      <Card title="NID photos (opening them is recorded)">
        <div className="grid-2">
          {c.documents.map((d) => (
            <figure key={d.id} style={{ margin: 0 }}>
              <figcaption className="small">{d.side === 'front' ? 'Front' : d.side === 'back' ? 'Back' : d.side}</figcaption>
              {d.mime === 'application/pdf' ? <a href={`/api/documents/${d.id}`}>Download PDF</a>
                // A plain img on purpose: the private document must not go through the image optimizer cache.
                : <img src={`/api/documents/${d.id}`} alt={`NID ${d.side}`} style={{ maxInlineSize: '100%', borderRadius: 8, border: '1px solid var(--line)' }} />}
            </figure>
          ))}
        </div>
      </Card>
      {open ? (
        <div className="grid-2">
          <Card title="Approve">
            <ActionForm action={decideNidAction}>
              <input type="hidden" name="id" value={c.submission.id} />
              <TextField label="Name exactly as on the NID" name="nameOnCard" maxLength={100} autoComplete="off" />
              <TextField label="NID number" name="nidNumber" inputMode="numeric" maxLength={20} autoComplete="off" />
              <Submit name="do" value="approve">Approve NID</Submit>
            </ActionForm>
          </Card>
          <Card title="Reject">
            <ActionForm action={decideNidAction}>
              <input type="hidden" name="id" value={c.submission.id} />
              <TextField label="Reason (the customer sees this)" name="reason" maxLength={300} placeholder="Name does not match the NID. Please fix your profile." />
              <Submit variant="danger" name="do" value="reject">Reject</Submit>
            </ActionForm>
          </Card>
        </div>
      ) : <p className="small">Already decided: {c.submission.status}{c.submission.rejectReason ? ` — ${c.submission.rejectReason}` : ''}.</p>}
    </>
  );
}
