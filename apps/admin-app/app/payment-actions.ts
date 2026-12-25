'use server';
// Payment settings (deposit wallet address, bank / e-wallet providers) and manual deposit decisions.
// Every action checks the signed-in staff member itself. A settings change by finance waits until an admin approves it
// on the Approvals page; an admin's change is in effect at once (the database checks it again). Every step is audited.
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/session';
import { askMessage } from '@/lib/approval-message';
import { services } from '@/lib/services';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const need = async () => { const s = await services(); if (!s) throw new Error('The Admin CMS needs the database. Start the site with start-dev.cmd.'); return s; };

/** "25" or "25.50" → minor units as a string; null when it is not an amount. */
function toMinor(v: string): string | null {
  const m = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(v.trim().replace(/,/g, ''));
  if (!m) return null;
  const n = BigInt(m[1]!) * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
  return n > 0n ? n.toString() : null;
}

export async function requestAddressAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('payments.settings');
  const r = await s.staff.request(staff, 'payment_settings', { action: 'set_address', address: str(fd, 'address', 100) }, str(fd, 'reason', 500));
  revalidatePath('/wallet'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

export async function requestProviderAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('payments.settings');
  const code = str(fd, 'code', 30);
  const min = toMinor(str(fd, 'min', 20)), max = toMinor(str(fd, 'max', 20));
  if (!min || !max) return { ok: false, message: 'Enter the minimum and maximum like 10 or 10.50.' };
  const payload = {
    action: code ? 'edit_provider' : 'add_provider', code: code || undefined,
    kind: str(fd, 'kind', 10), name: str(fd, 'name', 80), currencies: fd.getAll('currencies').map(String).slice(0, 5),
    minMinor: min, maxMinor: max, processingTime: str(fd, 'processingTime', 80),
    details: {
      accountName: str(fd, 'accountName', 100), accountNumber: str(fd, 'accountNumber', 60), bankName: str(fd, 'bankName', 100), branch: str(fd, 'branch', 100),
      swift: str(fd, 'swift', 20), routing: str(fd, 'routing', 30), instructions: str(fd, 'instructions', 400),
    },
  };
  const r = await s.staff.request(staff, 'payment_settings', payload, str(fd, 'reason', 500));
  revalidatePath('/providers'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

export async function toggleProviderAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('payments.settings');
  const action = str(fd, 'on', 5) === 'true' ? 'enable_provider' : 'disable_provider';
  const r = await s.staff.request(staff, 'payment_settings', { action, code: str(fd, 'code', 30) }, str(fd, 'reason', 500));
  revalidatePath('/providers'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

const REVIEW: Record<string, string> = {
  approved: 'Approved. The money is now in the customer\'s account.',
  waiting_admin: 'Your approval is recorded. An admin must approve it too.',
  rejected: 'Rejected. The customer sees that the payment was not received.',
  already: 'You already decided on this deposit. Ask an admin.',
  closed: 'This deposit is no longer waiting for a decision.',
  not_found: 'Deposit not found.',
};

export async function reviewDepositAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('deposits.review');
  const vote = str(fd, 'vote', 10) === 'approve' ? 'approve' : 'reject';
  const note = str(fd, 'note', 500).trim();
  if (vote === 'reject' && note.length < 5) return { ok: false, message: 'Write why you reject it (at least 5 characters). The customer sees it.' };
  if (await (async () => { try { return (await s.query(`SELECT 1 AS x FROM kill_switches WHERE key IN ('pause_deposits', 'read_only_mode') AND engaged AND engaged_until > now()`, [])).length > 0; } catch { return true; } })() && vote === 'approve') {
    return { ok: false, message: 'Deposits are paused (emergency switch). Approve after the pause ends.' };
  }
  const id = str(fd, 'id', 40);
  const r = await s.money.reviewManualDeposit(staff.id, id, vote, note || null);
  await s.staff.audit(staff.id, `deposit.${vote}`, id, { result: r.ok ? r.result : 'not_found' });
  revalidatePath('/deposits');
  if (!r.ok) return { ok: false, message: REVIEW.not_found! };
  return { ok: r.result === 'approved' || r.result === 'waiting_admin' || r.result === 'rejected', message: REVIEW[r.result] ?? 'Done.' };
}
