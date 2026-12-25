/**
 * Offline payouts in batches (platform brief Step 15, migration 0039). For payouts that no provider can send, staff
 * pay by hand: they make a batch of held payouts of one channel and currency, download its file, pay each one at the
 * bank or wallet, then mark each payout paid (bank reference + proof file) or failed (money back to the customer).
 *
 *  - Only held payouts that no provider ever tried may join a batch, so a payout is never paid twice (database rule).
 *  - Joining a batch moves the payout and its withdrawal to 'sent' (provider 'offline'); the payout worker never
 *    touches them again. Paid: the ledger moves the held money to the 'offline' clearing account. Failed: rejected.
 *  - The proof file is checked, scanned and encrypted by the caller (admin action) before it reaches markPaid.
 *  - The batch file holds the customers' full destinations: every download is counted and written as an event, and
 *    the admin action writes the audit log.
 * Callers check the staff member's permission first.
 */
import type { Query } from '@helogen/identity';
import type { LedgerRepo } from './repo.ts';
import { CHANNEL_NAMES, OFFLINE, type PayoutChannel } from './payout.ts';

export const OFFLINE_CHANNELS: readonly PayoutChannel[] = ['bank', 'bkash', 'nagad', 'crypto'];
/** Most payouts in one batch. */
export const BATCH_MAX = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REFERENCE = /^[A-Za-z0-9 ._:/#-]{3,80}$/;
const CUR = /^[A-Z]{3}$/;

export const BATCH_MESSAGES = {
  channel: 'Choose bank, bKash, Nagad or crypto.',
  none: 'No held payouts to pay by hand for this method and currency.',
  reference: 'Enter the bank or wallet reference (3 to 80 letters, numbers or . _ : / # -).',
  reason: 'Write why it failed (3 to 200 characters).',
  notOpen: 'This payout is not waiting to be paid any more.',
} as const;

/** Proof file already checked, scanned, encrypted and stored by the caller. */
export interface StoredProof { storageKey: string; keySealed: string; sha256: string; mime: 'application/pdf' | 'image/jpeg' | 'image/png' }

export interface ReadyGroup { channel: PayoutChannel; currency: string; count: number; totalMinor: bigint; oldest: Date }
export interface BatchRow {
  id: string; channel: PayoutChannel; currency: string; status: 'open' | 'closed'; count: number; totalMinor: bigint; createdBy: string; createdAt: Date;
  exportedAt: Date | null; exportCount: number; closedAt: Date | null; open: number; paid: number; failed: number;
}
export interface BatchPayout {
  id: string; withdrawalId: string; userId: string; amountMinor: bigint; currency: string; status: string; hint: string | null;
  paidReference: string | null; hasProof: boolean; reason: string | null; doneBy: string | null; doneAt: Date | null;
}

const big = (v: unknown) => BigInt(String(v ?? 0));
const dateN = (v: unknown) => (v ? new Date(String(v)) : null);

/** Held payouts that may be paid by hand, by channel and currency. */
export async function offlineReady(q: Query): Promise<ReadyGroup[]> {
  const rows = await q(
    `SELECT channel, currency, count(*)::int AS n, sum(amount_minor)::text AS total, min(created_at) AS oldest FROM payouts
     WHERE status = 'held' AND NOT provider_tried AND attempts = 0 AND batch_id IS NULL AND channel <> 'card'
     GROUP BY channel, currency ORDER BY min(created_at)`, []);
  return rows.map((r) => ({ channel: r.channel as PayoutChannel, currency: String(r.currency), count: Number(r.n), totalMinor: big(r.total), oldest: new Date(String(r.oldest)) }));
}

/** Makes a batch of the oldest ready payouts (at most BATCH_MAX). */
export async function makeBatch(q: Query, i: { channel: unknown; currency: unknown; staffId: string }): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const channel = OFFLINE_CHANNELS.find((c) => c === i.channel);
  if (!channel || typeof i.currency !== 'string' || !CUR.test(i.currency) || !UUID.test(i.staffId)) return { ok: false, message: BATCH_MESSAGES.channel };
  const r = (await q(`SELECT payout_batch_make($1, $2, $3::uuid, $4::int) AS id`, [channel, i.currency, i.staffId, BATCH_MAX]))[0];
  return r?.id ? { ok: true, id: String(r.id) } : { ok: false, message: BATCH_MESSAGES.none };
}

export async function batches(q: Query, limit = 50): Promise<BatchRow[]> {
  const rows = await q(
    `SELECT b.*, (SELECT count(*) FILTER (WHERE p.status = 'sent') FROM payouts p WHERE p.batch_id = b.id)::int AS open_n,
            (SELECT count(*) FILTER (WHERE p.status = 'completed') FROM payouts p WHERE p.batch_id = b.id)::int AS paid_n,
            (SELECT count(*) FILTER (WHERE p.status = 'failed') FROM payouts p WHERE p.batch_id = b.id)::int AS failed_n
     FROM payout_batches b ORDER BY b.status, b.created_at DESC LIMIT $1`, [limit]);
  return rows.map((r) => ({
    id: String(r.id), channel: r.channel as PayoutChannel, currency: String(r.currency), status: r.status as 'open' | 'closed', count: Number(r.payout_count),
    totalMinor: big(r.total_minor), createdBy: String(r.created_by), createdAt: new Date(String(r.created_at)), exportedAt: dateN(r.exported_at),
    exportCount: Number(r.export_count), closedAt: dateN(r.closed_at), open: Number(r.open_n), paid: Number(r.paid_n), failed: Number(r.failed_n),
  }));
}

export async function batchPayouts(q: Query, batchId: string): Promise<BatchPayout[]> {
  if (!UUID.test(batchId)) return [];
  const rows = await q(
    `SELECT p.id, p.withdrawal_id, w.user_id, p.amount_minor, p.currency, p.status, w.destination_hint, p.paid_reference, p.proof_storage_key IS NOT NULL AS has_proof,
            CASE WHEN p.status = 'failed' THEN p.last_error END AS reason, p.done_by, p.done_at
     FROM payouts p JOIN withdrawals w ON w.id = p.withdrawal_id WHERE p.batch_id = $1 ORDER BY p.created_at`, [batchId]);
  return rows.map((r) => ({
    id: String(r.id), withdrawalId: String(r.withdrawal_id), userId: String(r.user_id), amountMinor: big(r.amount_minor), currency: String(r.currency), status: String(r.status),
    hint: r.destination_hint ? String(r.destination_hint) : null, paidReference: r.paid_reference ? String(r.paid_reference) : null, hasProof: r.has_proof === true || r.has_proof === 't',
    reason: r.reason ? String(r.reason) : null, doneBy: r.done_by ? String(r.done_by) : null, doneAt: dateN(r.done_at),
  }));
}

/** A spreadsheet cell that can never run as a formula. */
const cell = (v: string) => {
  const safe = /^-?\d+(\.\d+)?$/.test(v) ? v : /^[=+\-@\t\r|%]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const amountText = (v: bigint) => `${v / 100n}.${(v % 100n).toString().padStart(2, '0')}`;

/**
 * The batch file (CSV): one line per payout still to pay, with the full destination opened for this download only.
 * Each download is counted on the batch and written as an event on each payout. Null when the batch does not exist.
 */
export async function batchFile(q: Query, batchId: string, staffId: string, unseal: (sealed: string, userId: string) => string | null): Promise<{ name: string; csv: string; count: number } | null> {
  if (!UUID.test(batchId) || !UUID.test(staffId)) return null;
  const b = (await q(`UPDATE payout_batches SET exported_at = now(), exported_by = $2, export_count = export_count + 1 WHERE id = $1 RETURNING channel, currency, created_at`, [batchId, staffId]))[0];
  if (!b) return null;
  const rows = await q(
    `SELECT p.id, p.withdrawal_id, w.user_id, p.amount_minor, p.currency, w.destination_sealed FROM payouts p JOIN withdrawals w ON w.id = p.withdrawal_id
     WHERE p.batch_id = $1 AND p.status = 'sent' ORDER BY p.created_at`, [batchId]);
  if (rows.length) await q(`INSERT INTO payout_events (payout_id, kind, staff_id) SELECT id, 'exported', $2 FROM payouts WHERE batch_id = $1 AND status = 'sent'`, [batchId, staffId]);
  const lines = [['payout', 'withdrawal', 'method', 'amount', 'currency', 'pay to', 'your reference'].join(',')];
  for (const r of rows) {
    const to = r.destination_sealed ? unseal(String(r.destination_sealed), String(r.user_id)) : null;
    lines.push([String(r.id), String(r.withdrawal_id), CHANNEL_NAMES[b.channel as PayoutChannel], amountText(big(r.amount_minor)), String(r.currency),
      to ?? 'CANNOT READ - mark failed', `HG-${String(r.withdrawal_id).slice(0, 8)}`].map(cell).join(','));
  }
  const day = new Date(String(b.created_at)).toISOString().slice(0, 10);
  return { name: `payout-batch-${day}-${b.channel}-${b.currency}-${batchId.slice(0, 8)}.csv`, csv: `${lines.join('\r\n')}\r\n`, count: rows.length };
}

/**
 * Marks offline payouts paid: one payout, or every payout of a batch still open. The ledger moves each one's held
 * money out (amount after fee to the 'offline' clearing account, fee to fee income). Returns how many were paid.
 */
export async function markPaid(q: Query, ledger: LedgerRepo, i: { payoutId?: string; batchId?: string; reference: unknown; proof: StoredProof; staffId: string }): Promise<{ ok: true; paid: number } | { ok: false; message: string }> {
  const reference = typeof i.reference === 'string' ? i.reference.trim() : '';
  if (!REFERENCE.test(reference)) return { ok: false, message: BATCH_MESSAGES.reference };
  const target = targetOf(i);
  if (!target || !UUID.test(i.staffId)) return { ok: false, message: BATCH_MESSAGES.notOpen };
  const rows = await q(
    `UPDATE payouts SET status = 'completed', paid_reference = $2, proof_storage_key = $3, proof_key_sealed = $4, proof_sha256 = $5, proof_mime = $6,
            done_by = $7, done_at = now(), checked_at = now(), last_error = NULL
     WHERE ${target.column} = $1 AND status = 'sent' AND provider = '${OFFLINE}'
     RETURNING id, withdrawal_id, amount_minor, currency, provider_ref`,
    [target.id, reference, i.proof.storageKey, i.proof.keySealed, i.proof.sha256, i.proof.mime, i.staffId]);
  if (!rows.length) return { ok: false, message: BATCH_MESSAGES.notOpen };
  for (const r of rows) {
    await q(`INSERT INTO payout_events (payout_id, kind, detail, staff_id) VALUES ($1, 'completed', $2, $3)`, [String(r.id), `offline ${reference}`.slice(0, 200), i.staffId]);
    await ledger.ensureClearing(OFFLINE, String(r.currency));
    await ledger.completeWithdrawal(String(r.withdrawal_id), { amountMinor: big(r.amount_minor), currency: String(r.currency), providerRef: String(r.provider_ref), payoutProvider: OFFLINE });
  }
  return { ok: true, paid: rows.length };
}

/** Marks offline payouts failed (one, or the rest of a batch): each withdrawal is rejected and the money goes back. */
export async function markFailed(q: Query, ledger: LedgerRepo, i: { payoutId?: string; batchId?: string; reason: unknown; staffId: string }): Promise<{ ok: true; failed: number } | { ok: false; message: string }> {
  const reason = typeof i.reason === 'string' ? i.reason.replace(/[^\x20-\x7e]/g, ' ').trim() : '';
  if (reason.length < 3 || reason.length > 200) return { ok: false, message: BATCH_MESSAGES.reason };
  const target = targetOf(i);
  if (!target || !UUID.test(i.staffId)) return { ok: false, message: BATCH_MESSAGES.notOpen };
  const rows = await q(
    `UPDATE payouts SET status = 'failed', last_error = $2, done_by = $3, done_at = now() WHERE ${target.column} = $1 AND status = 'sent' AND provider = '${OFFLINE}' RETURNING id, withdrawal_id`,
    [target.id, reason, i.staffId]);
  if (!rows.length) return { ok: false, message: BATCH_MESSAGES.notOpen };
  for (const r of rows) {
    await q(`INSERT INTO payout_events (payout_id, kind, detail, staff_id) VALUES ($1, 'failed', $2, $3)`, [String(r.id), reason, i.staffId]);
    await ledger.releaseWithdrawal(String(r.withdrawal_id), 'rejected', { reason: `Payout failed: ${reason}`.slice(0, 200) });
  }
  return { ok: true, failed: rows.length };
}

/** Exactly one of a payout or a batch; the column name is fixed here, never taken from input. */
const targetOf = (i: { payoutId?: string; batchId?: string }): { column: 'id' | 'batch_id'; id: string } | null => {
  if (i.payoutId && UUID.test(i.payoutId) && !i.batchId) return { column: 'id', id: i.payoutId };
  if (i.batchId && UUID.test(i.batchId) && !i.payoutId) return { column: 'batch_id', id: i.batchId };
  return null;
};

/** The stored proof of a paid offline payout (to open it for staff). The admin route writes the audit log. */
export async function payoutProof(q: Query, payoutId: string, staffId: string): Promise<{ storageKey: string; keySealed: string; sha256: string; mime: string } | null> {
  if (!UUID.test(payoutId) || !UUID.test(staffId)) return null;
  const r = (await q(`SELECT proof_storage_key, proof_key_sealed, proof_sha256, proof_mime FROM payouts WHERE id = $1 AND proof_storage_key IS NOT NULL`, [payoutId]))[0];
  if (!r) return null;
  await q(`INSERT INTO payout_events (payout_id, kind, staff_id) VALUES ($1, 'proof_viewed', $2)`, [payoutId, staffId]);
  return { storageKey: String(r.proof_storage_key), keySealed: String(r.proof_key_sealed), sha256: String(r.proof_sha256), mime: String(r.proof_mime) };
}
