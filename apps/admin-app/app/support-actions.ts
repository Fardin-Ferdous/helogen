'use server';
// Back-office support, invite and partner actions (Phase 9). Every action checks the signed-in staff member and
// the permission itself; the services audit each step; the database rules hold a third time.
import { revalidatePath } from 'next/cache';
import { can, type Staff } from '@helogen/staff';
import { askMessage } from '@/lib/approval-message';
import { services } from '@/lib/services';
import { requireStaff } from '@/lib/session';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const need = async () => { const s = await services(); if (!s) throw new Error('The Admin CMS needs the database.'); return s; };
const actor = (staff: Staff) => ({ id: staff.id, name: staff.name, canSupport: can(staff, 'support.tickets'), canPin: can(staff, 'support.pin') });
const SUPPORT_ERR: Record<string, string> = { invalid: 'Write a message first.', closed: 'This ticket is closed.', not_found: 'Ticket not found.' };

export async function staffReplyAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('support.tickets');
  const s = await need();
  const id = str(fd, 'id', 40);
  const r = await s.support.staffReply(actor(staff), id, str(fd, 'message', 5000), fd.get('internal') === 'on');
  revalidatePath(`/support/${id}`);
  return r.ok ? { ok: true, message: fd.get('internal') === 'on' ? 'Note saved (staff only).' : 'Answer sent.' } : { message: SUPPORT_ERR[r.error] ?? 'Could not send.' };
}

export async function staffTicketAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('support.tickets');
  const s = await need();
  const id = str(fd, 'id', 40);
  const what = str(fd, 'do', 20);
  const r = what === 'close' ? await s.support.staffClose(actor(staff), id) : await s.support.assign(actor(staff), id, what === 'take');
  revalidatePath(`/support/${id}`);
  return r.ok ? { ok: true, message: what === 'close' ? 'Ticket closed.' : what === 'take' ? 'Assigned to you.' : 'Unassigned.' } : { message: 'Not possible (closed or not found).' };
}

/** Live chat for staff: messages newer than `afterId` (the chat window asks every few seconds). */
export async function staffChatPoll(ticketId: string, afterId: number) {
  const { staff } = await requireStaff('support.tickets');
  const s = await need();
  const t = await s.support.staffTicket(actor(staff), ticketId, Number.isSafeInteger(afterId) && afterId > 0 ? afterId : 0);
  if (!t) return { status: 'closed', messages: [] };
  return { status: t.ticket.status, messages: t.messages.filter((m) => m.id > afterId).map((m) => ({ id: m.id, author: m.author, internal: m.internal, body: m.body, at: m.createdAt.toISOString() })) };
}

export async function pinCheckAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('support.pin');
  const s = await need();
  const r = await s.support.verifyPin(actor(staff), str(fd, 'customerId', 40), str(fd, 'pin', 6));
  const words = { ok: 'Right PIN: the caller is the customer.', wrong: 'Wrong PIN. Do not discuss the account.', locked: 'Locked after 3 wrong tries (1 hour). The customer has been told.', not_set: 'This customer has no support PIN. Verify another way or ask them to set one.', invalid: 'A PIN is 6 digits.', limited: 'Too many PIN checks from you this hour. This was logged; ask a colleague.' } as const;
  return { ok: r === 'ok', message: words[r] };
}

export async function referralDecisionAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('referrals.review');
  const s = await need();
  const approve = str(fd, 'do', 10) === 'approve';
  const ok = await s.growth.decide(staff, str(fd, 'id', 40), approve);
  revalidatePath('/referrals');
  return ok ? { ok: true, message: approve ? 'Approved: the reward is paid when its 30 days are over.' : 'Blocked: no reward.' }
    : { message: approve ? 'Cannot approve: a same device, payment or identity signal exists, or it was already decided.' : 'Already decided.' };
}

export async function partnerDecisionAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('partners.manage');
  const s = await need();
  const d = str(fd, 'do', 10);
  if (!['approve', 'reject', 'suspend', 'resume'].includes(d)) return { message: 'Unknown action.' };
  const ok = await s.growth.decidePartner(staff, str(fd, 'userId', 40), d as 'approve' | 'reject' | 'suspend' | 'resume', str(fd, 'rate', 6), str(fd, 'reason', 300));
  revalidatePath('/partners');
  return ok ? { ok: true, message: `Done: ${d}.` } : { message: d === 'approve' ? 'Give a rate from 0 to 20 USD per lot.' : d === 'resume' ? 'Not possible.' : 'Write a reason (the partner sees the status, not the reason).' };
}

// Step 18: partner uplines (one staff member, audited) and level shares (an admin approves).
export async function partnerUplineAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('partners.manage');
  const s = await need();
  const r = await s.growth.setUpline(staff, str(fd, 'userId', 40), str(fd, 'parentId', 40));
  revalidatePath('/partners');
  return r === true ? { ok: true, message: 'Upline saved. It counts for new trades only.' } : { message: r };
}

export async function requestPartnerLevelAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('partners.manage');
  const s = await need();
  const r = await s.staff.request(staff, 'trading_settings', { section: 'ib_level_splits', input: { level: str(fd, 'level', 2), percent: str(fd, 'percent', 6) } }, str(fd, 'reason', 500));
  revalidatePath('/partners'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r, 'Sent for approval. An admin must approve it.') } : { message: r.message };
}

// Step 19: partner plans (an admin approves) and each partner's plan (one staff member, audited).
export async function partnerPlanAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('partners.manage');
  const s = await need();
  const r = await s.growth.setPlan(staff, str(fd, 'userId', 40), str(fd, 'planCode', 40));
  revalidatePath('/partners');
  return r === true ? { ok: true, message: 'Plan saved. It counts for new trades only.' } : { message: r };
}

export async function requestPartnerPlanAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('partners.manage');
  const s = await need();
  const input = { code: str(fd, 'code', 40), name: str(fd, 'name', 80), kind: str(fd, 'kind', 20), rate: str(fd, 'rate', 10), rates: str(fd, 'rates', 6000), cpa: str(fd, 'cpa', 12), cpaMinDeposit: str(fd, 'cpaMinDeposit', 14) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'partner_plans', input }, str(fd, 'reason', 500));
  revalidatePath('/partners'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r, 'Sent for approval. An admin must approve it.') } : { message: r.message };
}

// Step 21: marketing materials for partners. Banners: type and size read from the bytes, virus-checked; audited.
export async function addMaterialAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('partners.manage');
  const s = await need();
  const title = str(fd, 'title', 100);
  if (str(fd, 'kind', 10) === 'text') {
    const r = await s.marketing.addText(staff, { title, body: str(fd, 'body', 2100) });
    revalidatePath('/materials');
    return r.ok ? { ok: true, message: 'Text added. Partners can use it now.' } : { message: r.message };
  }
  const f = fd.get('file');
  if (!(f instanceof File) || f.size === 0) return { message: 'Choose an image file.' };
  if (f.size > 900_000) return { message: 'The image can be at most 900 KB.' };
  const bytes = new Uint8Array(await f.arrayBuffer());
  const scan = await s.payoutFiles.scanner.scan(Buffer.from(bytes)).catch(() => null);
  if (!scan) return { message: 'The virus check is not answering. Try again in a minute.' };
  if (!scan.clean) return { message: 'This file did not pass the virus check.' };
  const r = await s.marketing.addBanner(staff, { title, bytes });
  revalidatePath('/materials');
  return r.ok ? { ok: true, message: 'Banner added. Partners can download it now.' } : { message: r.message };
}

export async function archiveMaterialAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('partners.manage');
  const s = await need();
  const ok = await s.marketing.archiveAsset(staff, str(fd, 'id', 40));
  revalidatePath('/materials');
  return ok ? { ok: true, message: 'Archived. Partners no longer see it.' } : { message: 'Nothing changed.' };
}
