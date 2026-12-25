'use server';
// Legal documents (owner's final brief, 2026-12-12). The author (admin or compliance) writes a draft and sends it for
// review; an admin approves it or sends it back; an admin publishes it. Every step checks the session and
// permission again, is validated by LegalService (and the database), and is written to the audit log.
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const need = async () => { const s = await services(); if (!s) throw new Error('The Admin CMS needs the database. Start the site with start-dev.cmd.'); return s; };
const input = (fd: FormData) => ({ title: str(fd, 'title', 200), body: str(fd, 'body', 100_500), jurisdiction: str(fd, 'jurisdiction', 200), effectiveOn: str(fd, 'effectiveOn', 20), changeNote: str(fd, 'changeNote', 600) });
const done = (id?: string) => { revalidatePath('/legal'); if (id) revalidatePath(`/legal/${id}`); revalidatePath('/readiness', 'layout'); };

export async function createLegalDraftAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('legal.edit');
  const r = await s.legal.createDraft(staff.id, str(fd, 'slug', 40), str(fd, 'locale', 4), input(fd));
  if (!r.ok) return { ok: false, message: r.message };
  await s.staff.audit(staff.id, 'legal.draft_created', r.id, { slug: str(fd, 'slug', 40), locale: str(fd, 'locale', 4) });
  done(r.id);
  return { ok: true, message: 'Draft saved. Send it for review when it is ready.', open: { href: `/legal/${r.id}`, label: 'Open the draft' } };
}

export async function updateLegalDraftAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('legal.edit');
  const id = str(fd, 'id', 40);
  const r = await s.legal.updateDraft(staff.id, id, input(fd));
  if (!r.ok) return { ok: false, message: r.message };
  await s.staff.audit(staff.id, 'legal.draft_saved', id);
  done(id);
  return { ok: true, message: 'Draft saved.' };
}

export async function submitLegalAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('legal.edit');
  const id = str(fd, 'id', 40);
  const r = await s.legal.submit(staff.id, id);
  if (!r.ok) return { ok: false, message: r.message };
  await s.staff.audit(staff.id, 'legal.sent_for_review', id);
  done(id);
  return { ok: true, message: 'Sent for review. An admin must approve it.' };
}

export async function reviewLegalAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('legal.approve');
  const id = str(fd, 'id', 40);
  const decision = str(fd, 'decision', 10) === 'approve' ? 'approve' : 'return';
  const r = await s.legal.review(staff.id, id, decision, str(fd, 'note', 600));
  if (!r.ok) return { ok: false, message: r.message };
  await s.staff.audit(staff.id, decision === 'approve' ? 'legal.approved' : 'legal.returned', id);
  done(id);
  return { ok: true, message: decision === 'approve' ? 'Approved. An admin can now publish it.' : 'Sent back to the author with your note.' };
}

export async function publishLegalAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('legal.publish');
  const id = str(fd, 'id', 40);
  const r = await s.legal.publish(staff.id, id);
  if (!r.ok) return { ok: false, message: r.message };
  const v = await s.legal.get(id);
  await s.staff.audit(staff.id, 'legal.published', id, { slug: v?.slug, locale: v?.locale, version: v?.version });
  done(id);
  return { ok: true, message: 'Published. Customers see this version now; the one before it is kept in the history.' };
}

export async function withdrawLegalAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const id = str(fd, 'id', 40);
  const v = await s.legal.get(id);
  if (!v) return { ok: false, message: 'This version was not found.' };
  // A draft is withdrawn by its author; an approved or published text only by an admin (legal.publish).
  const { staff } = await requireStaff(v.status === 'draft' ? 'legal.edit' : 'legal.publish');
  const r = await s.legal.withdraw(staff.id, id, str(fd, 'reason', 600), v.status);
  if (!r.ok) return { ok: false, message: r.message };
  await s.staff.audit(staff.id, 'legal.withdrawn', id, { status: v.status });
  done(id);
  return { ok: true, message: v.status === 'published' ? 'Withdrawn. Customers no longer see this document.' : 'Withdrawn.' };
}
