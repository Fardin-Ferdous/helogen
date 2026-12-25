// Document upload (multipart, one file). Same-origin only, signed-in only, size checked before reading.
// The file's bytes decide what it is; the browser's file name and type are ignored.
import { assertSameOrigin, currentUser, currentLocale } from '@/lib/session';
import { json } from '@/lib/api';
import { kyc } from '@/lib/kyc';
import { say } from '@/lib/words';
import { KYC_CONFIG } from '@helogen/kyc';

const MAX_BODY = KYC_CONFIG.UPLOAD.maxBytes + 64 * 1024; // one file + form overhead

export async function POST(request: Request): Promise<Response> {
  try {
    await assertSameOrigin(request);
    const sess = await currentUser();
    if (!sess) return json({ ok: false, error: 'signed_out' }, 401);
    const declared = Number(request.headers.get('content-length') ?? NaN);
    if (!Number.isFinite(declared) || declared > MAX_BODY) return json({ ok: false, message: say(await currentLocale(), 'The file is larger than 10 MB.') }, 413);
    if (!(request.headers.get('content-type') ?? '').startsWith('multipart/form-data')) return json({ ok: false, error: 'bad_request' }, 400);
    const k = await kyc();
    if (!k) return json({ ok: false, error: 'unavailable' }, 503);
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File) || form.getAll('file').length !== 1) return json({ ok: false, error: 'bad_request' }, 400);
    if (file.size > KYC_CONFIG.UPLOAD.maxBytes) return json({ ok: false, message: say(await currentLocale(), 'The file is larger than 10 MB.') }, 413);
    const r = await k.kyc.upload(sess.user.id, { side: form.get('side'), bytes: Buffer.from(await file.arrayBuffer()) });
    if (!r.ok) return json({ ok: false, code: r.code, message: say(await currentLocale(), r.message) }, r.code === 'rate' ? 429 : 422);
    return json({ ok: true, document: r.document });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[kyc-upload]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}
