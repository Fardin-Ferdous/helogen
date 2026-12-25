'use server';
// NID review (Step 2). Each action checks the staff member and the permission itself; the KYC service checks the
// name and number; the database refuses a second customer with the same NID and any change to a decision.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { services } from '@/lib/services';
import { requireStaff } from '@/lib/session';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const WORDS = {
  not_found: 'This check is not waiting any more (already decided or not found).',
  name_mismatch: 'The name on the NID does not match the customer\'s profile name exactly. Reject it and ask the customer to fix the profile, or check your typing.',
  nid_format: 'An NID number has 10, 13 or 17 digits.',
  nid_used: 'This NID is already approved for another customer. Not approved; an AML case was opened.',
  reason: 'Write a reason for the customer (5–300 characters).',
  no_profile: 'The customer has no profile yet.',
} as const;

export async function decideNidAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const { staff } = await requireStaff('kyc.documents');
  const s = await services();
  if (!s) return { message: 'The Admin CMS needs the database.' };
  const id = str(fd, 'id', 40);
  const approve = str(fd, 'do', 10) === 'approve';
  const r = await s.kyc.decideIdentity(staff.id, id, approve
    ? { approve: true, nameOnCard: str(fd, 'nameOnCard', 120), nidNumber: str(fd, 'nidNumber', 30) }
    : { approve: false, reason: str(fd, 'reason', 400) });
  await s.staff.audit(staff.id, r.ok ? (approve ? 'kyc.nid_approved' : 'kyc.nid_rejected') : 'kyc.nid_refused', id, r.ok ? { customer: r.userId } : { why: r.code });
  if (!r.ok) return { message: WORDS[r.code] };
  revalidatePath('/verifications');
  redirect('/verifications?done=' + (approve ? 'approved' : 'rejected'));
}
