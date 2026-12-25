import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Card, StatusPill } from '@helogen/ui';
import { can } from '@helogen/staff';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import { customerLabels, staffNames } from '@/lib/queries';
import { ActionForm, Submit } from '../../../components/forms';
import { staffReplyAction, staffTicketAction } from '../../../support-actions';
import { LiveThread } from './chat';

export const metadata: Metadata = { title: 'Ticket' };

export default async function StaffTicket({ params }: { params: Promise<{ id: string }> }) {
  const { staff } = await requireStaff('support.tickets');
  const s = (await services())!;
  const { id } = await params;
  const data = await s.support.staffTicket({ id: staff.id, name: staff.name, canSupport: true, canPin: can(staff, 'support.pin') }, id);
  if (!data) notFound();
  const { ticket: t, messages } = data;
  const [who, names] = await Promise.all([customerLabels(s, staff, [t.userId]), staffNames(s)]);
  const open = t.status !== 'closed';
  return (
    <>
      <a className="small" href="/support">← Support</a>
      <h1>{t.ref}: {t.subject}</h1>
      <p className="row">
        {t.channel === 'chat' ? <StatusPill tone="pending">live chat</StatusPill> : <StatusPill tone="neutral">{t.category}</StatusPill>}
        <StatusPill tone={t.status === 'waiting_support' ? 'info' : 'neutral'}>{t.status.replace('_', ' ')}</StatusPill>
        <span className="small">Customer: <a href={`/customers/${t.userId}`}>{who.get(t.userId)}</a> · Assigned: {t.assignedTo ? names.get(t.assignedTo) : 'nobody'}</span>
      </p>
      <Card>
        <LiveThread ticketId={t.id} live={open && t.channel === 'chat'} initial={messages.map((m) => ({ id: m.id, author: m.author, internal: m.internal, body: m.body, at: m.createdAt.toISOString() }))} />
      </Card>
      {open ? (
        <div className="grid-2">
          <Card title="Answer">
            <ActionForm action={staffReplyAction} resetOnOk>
              <input type="hidden" name="id" value={t.id} />
              <label className="h-field"><span className="h-field__label">Message</span><textarea className="h-input h-textarea" name="message" rows={5} maxLength={4000} aria-label="Message" /></label>
              <label className="check"><input type="checkbox" name="internal" /> Staff note only (the customer will not see it)</label>
              <Submit>Send</Submit>
            </ActionForm>
            <p className="small">Never ask for a password, 2-step code or full card number. To confirm a caller, use the support PIN on the customer page.</p>
          </Card>
          <Card title="Ticket">
            <ActionForm action={staffTicketAction} className="row">
              <input type="hidden" name="id" value={t.id} />
              {t.assignedTo === staff.id ? <Submit variant="secondary" name="do" value="release">Unassign me</Submit> : <Submit variant="secondary" name="do" value="take">Assign to me</Submit>}
              <Submit variant="ghost" name="do" value="close">Close ticket</Submit>
            </ActionForm>
          </Card>
        </div>
      ) : <p className="small">Closed {t.closedAt?.toISOString().slice(0, 16).replace('T', ' ')} UTC by the {t.closedBy}.</p>}
    </>
  );
}
