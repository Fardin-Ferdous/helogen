'use server';
// Trading settings (platform brief Phase 1): account types, and later pricing groups, specs, sessions and swap.
// Every action checks the signed-in staff member itself. A finance change waits until an admin approves it on the
// Approvals page; an admin's change is in effect at once (the database compares every written row with the approved one).
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/session';
import { askMessage } from '@/lib/approval-message';
import { services } from '@/lib/services';
import { retryBridgeJob } from '@helogen/trading';
import { randomBytes, createHash } from 'node:crypto';
import { retryPayout, makeBatch, markPaid, markFailed, type StoredProof } from '@helogen/money';
import { retryMessage } from '@helogen/notify';
import { inspectFile, encryptFile } from '@helogen/kyc';
import type { AdminState } from './actions';

const str = (fd: FormData, k: string, max = 200) => String(fd.get(k) ?? '').slice(0, max);
const need = async () => { const s = await services(); if (!s) throw new Error('The Admin CMS needs the database. Start the site with start-dev.cmd.'); return s; };

export async function requestAccountTypeAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('pricing.edit');
  const input = {
    isNew: str(fd, 'isNew', 5) === 'true', id: str(fd, 'id', 40), name: str(fd, 'name', 60), summary: str(fd, 'summary', 200), bestFor: str(fd, 'bestFor', 80),
    group: str(fd, 'group', 20), recommended: fd.get('recommended') === 'on', spreadFromPips: str(fd, 'spreadFromPips', 10), spreadPercent: str(fd, 'spreadPercent', 10),
    commission: str(fd, 'commission', 20), commissionFrom: fd.get('commissionFrom') === 'on', minDeposit: str(fd, 'minDeposit', 20),
    maxLeverage: str(fd, 'maxLeverage', 10), leverageOptions: str(fd, 'leverageOptions', 200), marginCallPercent: str(fd, 'marginCallPercent', 10),
    stopOutPercent: str(fd, 'stopOutPercent', 10), platforms: fd.getAll('platforms').map(String).slice(0, 5), currencies: str(fd, 'currencies', 100),
    kinds: fd.getAll('kinds').map(String).slice(0, 3), cent: fd.get('cent') === 'on', enabled: fd.get('enabled') === 'on', sortOrder: str(fd, 'sortOrder', 10),
  };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'account_types', input }, str(fd, 'reason', 500));
  revalidatePath('/account-types'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

export async function requestPricingGroupAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('pricing.edit');
  const input = { isNew: str(fd, 'isNew', 5) === 'true', code: str(fd, 'code', 40), name: str(fd, 'name', 80), rules: str(fd, 'rules', 6000), enabled: fd.get('enabled') === 'on' };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'pricing_groups', input }, str(fd, 'reason', 500));
  revalidatePath('/pricing'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

export async function requestClientPricingAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('pricing.edit');
  const input = { userId: str(fd, 'userId', 40), group: str(fd, 'group', 40), spreadPercent: str(fd, 'spreadPercent', 10), commission: str(fd, 'commission', 20), note: str(fd, 'note', 250) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'client_pricing', input }, str(fd, 'reason', 500));
  revalidatePath('/pricing'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

export async function requestSpecAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('pricing.edit');
  const input = { symbol: str(fd, 'symbol', 12), contractSize: str(fd, 'contractSize', 10), minVolume: str(fd, 'minVolume', 10), maxVolume: str(fd, 'maxVolume', 10), volumeStep: str(fd, 'volumeStep', 10), maxLeverage: str(fd, 'maxLeverage', 6) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'symbol_specs', input }, str(fd, 'reason', 500));
  revalidatePath('/specs'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

/** Trading hours (Step 4): weekly windows in UTC for a category or one symbol. An admin approves. */
export async function requestSessionAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('pricing.edit');
  const input = { scope: str(fd, 'scope', 12), windows: str(fd, 'windows', 1000) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'market_sessions', input }, str(fd, 'reason', 500));
  revalidatePath('/sessions'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

/** Market holiday (Step 4): a whole UTC day closed for all markets, a category or one symbol. An admin approves. */
export async function requestHolidayAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('pricing.edit');
  const input = { day: str(fd, 'day', 10), scope: str(fd, 'scope', 12), name: str(fd, 'name', 80), active: str(fd, 'active', 5) || 'true' };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'market_holidays', input }, str(fd, 'reason', 500));
  revalidatePath('/sessions'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

/** Swap rate (Step 5): yearly percent for buy and sell, rollover days and the triple day. An admin approves. */
export async function requestSwapAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('pricing.edit');
  const input = { scope: str(fd, 'scope', 12), long: str(fd, 'long', 10), short: str(fd, 'short', 10), days: fd.getAll('days').map((d) => String(d).slice(0, 3)).slice(0, 7), tripleDay: str(fd, 'tripleDay', 4) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'symbol_swaps', input }, str(fd, 'reason', 500));
  revalidatePath('/swaps'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

/** Swap-free (Step 5): an account type or one customer pays no swap. An admin approves. */
export async function requestSwapFreeAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('pricing.edit');
  const input = { kind: str(fd, 'kind', 4), id: str(fd, 'id', 40), note: str(fd, 'note', 200), active: str(fd, 'active', 5) || 'true' };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'swap_free', input }, str(fd, 'reason', 500));
  revalidatePath('/swaps'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

// Dealing desk (Step 8): ask to close one customer trade at the market price. An admin approves it on
// the Approvals page; only then does it close (the database checks the approved request names this trade).
export async function requestPositionCloseAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('positions.view');
  const r = await s.staff.request(staff, 'position_close', { positionId: str(fd, 'positionId', 40) }, str(fd, 'reason', 500));
  revalidatePath('/positions'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r, 'Request sent. The trade closes at the market price when an admin approves it.') } : { ok: false, message: r.message };
}

// A-book / B-book (Step 9): ask to add or change a routing rule. An admin approves it (an admin's own change is in effect at once).
export async function requestRoutingAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('positions.view');
  const input = { kind: str(fd, 'kind', 10), value: str(fd, 'value', 60), book: str(fd, 'book', 1), active: str(fd, 'active', 5) || 'true', note: str(fd, 'note', 200) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'routing_rules', input }, str(fd, 'reason', 500));
  revalidatePath('/routing'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

/** MetaTrader bridge (Step 10): try a refused job again after the cause is fixed. One person; audited. */
export async function retryBridgeJobAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('positions.view');
  const id = str(fd, 'id', 20);
  if (!(await retryBridgeJob(s.query, id, staff.id))) return { ok: false, message: 'This job is not waiting for a retry any more.' };
  await s.staff.audit(staff.id, 'bridge.retry', id);
  revalidatePath('/bridge');
  return { ok: true, message: 'Sent again. The worker tries it within a few seconds.' };
}

/** Payouts (Step 11): send a held payout again after the cause is fixed. Finance; audited. */
export async function retryPayoutAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('withdrawals.approve');
  const id = str(fd, 'id', 40);
  if (!(await retryPayout(s.query, id, staff.id))) return { ok: false, message: 'This payout is not held any more.' };
  await s.staff.audit(staff.id, 'payout.retry', id);
  revalidatePath('/payouts');
  return { ok: true, message: 'Queued again. The payout worker sends it within a few seconds.' };
}

// Withdrawal limits (Step 12): ask to change a verification level's limits or one customer's own limits.
// An admin approves (an admin's own change is in effect at once); the database compares the written row with the approved one.
export async function requestLevelLimitsAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('payments.settings');
  const input = { level: str(fd, 'level', 10), perTx: str(fd, 'perTx', 20), daily: str(fd, 'daily', 20), monthly: str(fd, 'monthly', 20), count: str(fd, 'count', 6) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'withdrawal_limits', input }, str(fd, 'reason', 500));
  revalidatePath('/withdrawal-limits'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

export async function requestClientLimitsAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('payments.settings');
  const input = { userId: str(fd, 'userId', 40), perTx: str(fd, 'perTx', 20), daily: str(fd, 'daily', 20), monthly: str(fd, 'monthly', 20), count: str(fd, 'count', 6),
    active: str(fd, 'active', 5) || 'true', note: str(fd, 'note', 200) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'client_withdrawal_limits', input }, str(fd, 'reason', 500));
  revalidatePath('/withdrawal-limits'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

// Withdrawal fees (Step 13): ask to set the fee for one method and currency. An admin approves.
export async function requestWithdrawalFeeAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('payments.settings');
  const input = { channel: str(fd, 'channel', 10), currency: str(fd, 'currency', 3), fixed: str(fd, 'fixed', 20), percent: str(fd, 'percent', 10), max: str(fd, 'max', 20) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'withdrawal_fees', input }, str(fd, 'reason', 500));
  revalidatePath('/withdrawal-fees'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

// Customer messages (Step 17): wording changes need an admin's approval; a failed message can be sent again.
export async function requestWordingAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('content.edit');
  const input = { template: str(fd, 'template', 40), channel: str(fd, 'channel', 5), locale: str(fd, 'locale', 2), subject: str(fd, 'subject', 150), body: str(fd, 'body', 3000), reset: str(fd, 'reset', 1) };
  const r = await s.staff.request(staff, 'trading_settings', { section: 'notification_templates', input }, str(fd, 'reason', 500));
  revalidatePath('/notifications'); revalidatePath('/approvals');
  return r.ok ? { ok: true, message: askMessage(r) } : { ok: false, message: r.message };
}

export async function retryNotificationAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('content.edit');
  const id = str(fd, 'id', 20);
  if (!(await retryMessage(s.query, id))) return { ok: false, message: 'That message is not failed any more. Refresh the page.' };
  await s.staff.audit(staff.id, 'notification.retry', id);
  revalidatePath('/notifications');
  return { ok: true, message: 'It will be sent again in a few seconds.' };
}

// Offline payouts (Step 15): staff pay held payouts by hand. Finance (withdrawals.approve); every step audited.
export async function makePayoutBatchAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('withdrawals.approve');
  const r = await makeBatch(s.query, { channel: str(fd, 'channel', 10), currency: str(fd, 'currency', 3), staffId: staff.id });
  if (!r.ok) return { ok: false, message: r.message };
  await s.staff.audit(staff.id, 'payout.batch_made', r.id, { channel: str(fd, 'channel', 10), currency: str(fd, 'currency', 3) });
  revalidatePath('/payout-batches'); revalidatePath('/payouts');
  return { ok: true, message: `Batch made. Download its file, pay each one, then mark them paid.` };
}

/** The proof file (bank slip or screenshot): type checked from its bytes, virus-scanned, then stored encrypted. */
async function storeProof(s: Awaited<ReturnType<typeof need>>, fd: FormData): Promise<StoredProof | string> {
  const f = fd.get('proof');
  if (!(f instanceof File) || f.size === 0) return 'Attach the bank slip or screenshot (PDF, JPG or PNG).';
  if (f.size > 900_000) return 'The file is too big. Send a PDF or JPG under 1 MB.';
  const bytes = Buffer.from(await f.arrayBuffer());
  const kind = inspectFile(bytes);
  if (!kind.ok) return 'This file cannot be used. Send a PDF, JPG or PNG.';
  const scan = await s.payoutFiles.scanner.scan(bytes).catch(() => null);
  if (!scan) return 'The virus check is not answering. Try again in a minute.';
  if (!scan.clean) return 'This file did not pass the virus check.';
  const storageKey = randomBytes(32).toString('hex');
  const { data, key } = encryptFile(bytes, `payout-proof:${storageKey}`);
  await s.payoutFiles.blobs.put(storageKey, data);
  return { storageKey, keySealed: s.payoutFiles.cipher.encrypt(key.toString('base64'), `payout-proof:${storageKey}`), sha256: createHash('sha256').update(bytes).digest('hex'), mime: kind.mime };
}

export async function markPayoutPaidAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('withdrawals.approve');
  const payoutId = str(fd, 'payoutId', 40) || undefined;
  const batchId = str(fd, 'batchId', 40) || undefined;
  const reference = str(fd, 'reference', 100);
  if (!/^[A-Za-z0-9 ._:/#-]{3,80}$/.test(reference.trim())) return { ok: false, message: 'Enter the bank or wallet reference (3 to 80 letters, numbers or . _ : / # -).' };
  const proof = await storeProof(s, fd);
  if (typeof proof === 'string') return { ok: false, message: proof };
  const r = await markPaid(s.query, s.ledger, { payoutId, batchId, reference, proof, staffId: staff.id });
  if (!r.ok) return { ok: false, message: r.message };
  await s.staff.audit(staff.id, 'payout.offline_paid', payoutId ?? batchId ?? '', { batch: Boolean(batchId), paid: r.paid, reference: reference.trim(), proofSha256: proof.sha256 });
  revalidatePath('/payout-batches'); revalidatePath('/payouts'); revalidatePath('/withdrawals');
  return { ok: true, message: r.paid === 1 ? 'Marked paid. The withdrawal is complete.' : `${r.paid} payouts marked paid.` };
}

export async function markPayoutFailedAction(_prev: AdminState, fd: FormData): Promise<AdminState> {
  const s = await need();
  const { staff } = await requireStaff('withdrawals.approve');
  const payoutId = str(fd, 'payoutId', 40) || undefined;
  const batchId = str(fd, 'batchId', 40) || undefined;
  const r = await markFailed(s.query, s.ledger, { payoutId, batchId, reason: str(fd, 'reason', 200), staffId: staff.id });
  if (!r.ok) return { ok: false, message: r.message };
  await s.staff.audit(staff.id, 'payout.offline_failed', payoutId ?? batchId ?? '', { batch: Boolean(batchId), failed: r.failed });
  revalidatePath('/payout-batches'); revalidatePath('/payouts'); revalidatePath('/withdrawals');
  return { ok: true, message: r.failed === 1 ? 'Marked failed. The money went back to the customer.' : `${r.failed} payouts failed. The money went back.` };
}
