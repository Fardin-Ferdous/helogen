'use server';
// Back-office actions. Every action checks the signed-in staff member itself; StaffService checks the role
// again and writes the audit log; the database enforces the admin-approval rules a third time.
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { type ApprovalKind } from '@helogen/staff';
import { askMessage } from '@/lib/approval-message';
import { services, devLog } from '@/lib/services';
import { requireStaff, startStaffSession, clearStaffCookie, requestInfo } from '@/lib/session';
import { env } from '@/lib/env';

export interface AdminState { ok?: boolean; message?: string; link?: string; open?: { href: string; label: string } }
const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const need = async () => { const s = await services(); if (!s) throw new Error('The Admin CMS needs the database. Start the site with start-dev.cmd.'); return s; };

/* ---------- sign-in ---------- */

/** Development only: writes a one-time sign-in link to the log. Same answer whether or not the email exists. */
export async function devLinkAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const t = await s.staff.devLoginLink(str(fd, 'email', 254));
  if (t) devLog(`\n[dev-staff-login] ${new Date().toISOString()} → ${env.ADMIN_ORIGIN}/login/dev?token=${t}\n`);
  // Development only (devLoginLink gives a token only when ADMIN_DEV_LOGIN is on, and never in production): the link
  // is also shown as a button here, so nobody has to open the log file. Production staff sign in with security keys.
  if (t && env.NODE_ENV !== 'production' && env.ADMIN_DEV_LOGIN) {
    return { ok: true, message: 'Sign-in link ready (development only). It works once, for a short time.', open: { href: `/login/dev?token=${encodeURIComponent(t)}`, label: 'Open sign-in link' } };
  }
  return { ok: true, message: 'If this email belongs to staff, a sign-in link is now in logs\\dev-mail.log (development only).' };
}
/** Email + password sign-in (development only for now). The service checks the limits and writes the audit log. */
export async function passwordSignInAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const r = await s.staff.passwordLogin(str(fd, 'email', 254), str(fd, 'password', 256), await requestInfo());
  if (!r.ok) return { message: r.message };
  const wrong = await startStaffSession(r.token);
  if (wrong) return { message: wrong };
  redirect('/');
}
export async function devSignInAction(fd: FormData): Promise<void> {
  const s = await need();
  const r = await s.staff.devLogin(str(fd, 'token', 100), await requestInfo());
  if (!r.ok) redirect('/login?expired=1');
  if (await startStaffSession(r.token)) redirect('/login?portal=1');
  redirect('/');
}
export async function logoutAction(): Promise<void> {
  const s = await need();
  const { staff, token } = await requireStaff();
  await s.staff.logout(token, staff.id);
  await clearStaffCookie();
  redirect('/login');
}

/* ---------- withdrawals ---------- */

export async function approveWithdrawalAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('withdrawals.approve');
  const r = await s.staff.approveWithdrawal(staff, str(fd, 'id', 40));
  revalidatePath('/withdrawals');
  if (!r.ok) return { ok: false, message: r.message };
  return { ok: true, message: r.approved ? 'Approved: the money is on its way.' : 'Your approval is recorded. An admin must approve it too.' };
}
export async function rejectWithdrawalAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('withdrawals.approve');
  const r = await s.staff.rejectWithdrawal(staff, str(fd, 'id', 40), str(fd, 'reason', 500));
  revalidatePath('/withdrawals');
  return r.ok ? { ok: true, message: 'Rejected. The money went back to the customer.' } : { ok: false, message: r.message };
}

/* ---------- requests an admin approves ---------- */

export async function requestAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff();
  const kind = str(fd, 'kind', 30) as ApprovalKind;
  let payload: Record<string, unknown>;
  if (kind === 'balance_adjustment') {
    const amount = str(fd, 'amount', 20).trim();
    const m = /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/.exec(amount);
    if (!m) return { ok: false, message: 'Enter an amount like 25.00 or -25.00.' };
    const minor = BigInt(m[2]!) * 100n + BigInt((m[3] ?? '').padEnd(2, '0') || '0');
    payload = { customerId: str(fd, 'customerId', 40), accountId: str(fd, 'accountId', 40), amountMinor: (m[1] ? -minor : minor).toString() };
  } else if (kind === 'data_export') payload = { customerId: str(fd, 'customerId', 40) };
  else if (kind === 'kill_switch') payload = { key: str(fd, 'key', 40), engage: str(fd, 'engage', 5) === 'true' };
  else if (kind === 'role_change') {
    const action = str(fd, 'action', 10);
    payload = action === 'invite'
      ? { action, email: str(fd, 'email', 254), name: str(fd, 'name', 80), roles: fd.getAll('roles').map(String).slice(0, 4) }
      : action === 'roles' ? { action, staffId: str(fd, 'staffId', 40), roles: fd.getAll('roles').map(String).slice(0, 4) } : { action, staffId: str(fd, 'staffId', 40) };
  } else if (kind === 'customer_control') {
    // Lock, sign out, 2-step reset, leverage, archive... (owner, 2026-12-15). The staff service checks who may ask for
    // which action and looks at the customer again; the ids only say what to look at.
    const leverage = str(fd, 'leverage', 6);
    payload = { action: str(fd, 'action', 30), customerId: str(fd, 'customerId', 40), accountId: str(fd, 'accountId', 40) || undefined, strategyId: str(fd, 'strategyId', 40) || undefined, leverage: leverage ? Number(leverage) : undefined };
  } else return { ok: false, message: 'Unknown request.' };
  const r = await s.staff.request(staff, kind, payload, str(fd, 'reason', 500));
  revalidatePath('/approvals');
  if (kind === 'customer_control' && /^[0-9a-f-]{36}$/i.test(String(payload.customerId))) revalidatePath(`/customers/${String(payload.customerId)}`);
  if (kind === 'customer_control' && payload.action === 'close_strategy') revalidatePath('/copy-trading');
  if (r.ok && r.result && r.result.done === false) return { ok: false, message: `Not done: ${String(r.result.reason ?? 'it is not possible any more.')}` };
  return r.ok ? { ok: true, message: askMessage(r, 'Request sent. An admin must approve it before anything happens.') } : { ok: false, message: r.message };
}

export async function voteAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff();
  const vote = str(fd, 'vote', 10) === 'approve' ? 'approve' : 'reject';
  const r = await s.staff.vote(staff, str(fd, 'id', 40), vote);
  revalidatePath('/approvals'); revalidatePath('/switches'); revalidatePath('/exports');
  if (!r.ok) return { ok: false, message: r.message };
  if (r.status === 'rejected') return { ok: true, message: 'Rejected. Nothing happened.' };
  if (r.result && r.result.done === false) return { ok: false, message: `Approved, but not done: ${String(r.result.reason ?? 'it is not possible any more.')}` };
  return { ok: true, message: r.result && 'error' in r.result ? 'Approved, but it could not be carried out. Use "Try again".' : 'Approved and carried out.' };
}

export async function retryAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff();
  const r = await s.staff.retry(staff, str(fd, 'id', 40));
  revalidatePath('/approvals');
  return r.ok ? { ok: true, message: 'Done.' } : { ok: false, message: r.message };
}

/* ---------- compliance ---------- */

export async function closeCaseAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('aml.cases');
  const id = str(fd, 'id', 40);
  const r = await s.kyc.closeCase(staff.id, id, str(fd, 'note', 1000));
  if (!r.ok) return { ok: false, message: 'Write a note of at least 5 characters. The case may already be closed.' };
  await s.staff.audit(staff.id, 'aml.case_closed', id, { customer: r.userId });
  revalidatePath('/aml');
  return { ok: true, message: 'Case closed.' };
}

/* ---------- staff ---------- */

export async function enrollLinkAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('staff.manage');
  const r = await s.staff.enrollLink(staff, str(fd, 'staffId', 40));
  if (!r.ok) return { ok: false, message: 'Only invited staff without a security key can get a link.' };
  return { ok: true, message: 'Send this one-time link to the person (valid 24 hours). It lets them register their security key.', link: `${env.ADMIN_ORIGIN}/enroll/${r.token}` };
}

