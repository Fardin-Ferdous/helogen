// Offline payouts (Step 15): open the proof (bank slip) of a paid payout. Finance only; logged; shown so nothing runs.
import { payoutProof } from '@helogen/money';
import { decryptFile } from '@helogen/kyc';
import { requireStaff } from '@/lib/session';
import { services } from '@/lib/services';

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { staff } = await requireStaff('withdrawals.approve');
  const s = await services();
  const { id } = await ctx.params;
  const notFound = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const p = s ? await payoutProof(s.query, id, staff.id) : null;
  if (!s || !p) return notFound();
  const stored = await s.payoutFiles.blobs.get(p.storageKey);
  if (!stored) return notFound();
  let bytes: Buffer;
  try {
    const key = Buffer.from(s.payoutFiles.cipher.decrypt(p.keySealed, `payout-proof:${p.storageKey}`), 'base64');
    bytes = decryptFile(stored, key, `payout-proof:${p.storageKey}`);
  } catch { return notFound(); }
  await s.staff.audit(staff.id, 'payout.proof_viewed', id);
  const ext = EXT[p.mime] ?? 'bin';
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': p.mime, 'content-disposition': `${ext === 'pdf' ? 'attachment' : 'inline'}; filename="proof.${ext}"`,
      'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      'cache-control': 'no-store, private', 'cross-origin-resource-policy': 'same-origin',
    },
  });
}
