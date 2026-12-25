// Share a chart picture by link (flag terminal.share). POST takes the PNG the terminal drew (raw body, image/png) and
// returns the link's id. Always saved under the session's own user: no id is taken from the browser. Same-origin only;
// the size is checked before the body is read; the file's bytes decide what it is.
import { assertSameOrigin, currentUser } from '@/lib/session';
import { json } from '@/lib/api';
import { lookFlags } from '@/lib/look';
import { saveSnapshot } from '@/lib/terminal/snapshots';
import { SNAPSHOT } from '@/lib/terminal/snapshot-file';

export async function POST(request: Request): Promise<Response> {
  try {
    await assertSameOrigin(request);
    const sess = await currentUser();
    if (!sess) return json({ ok: false, error: 'signed_out' }, 401);
    if (!lookFlags().isOn('terminal.share')) return json({ ok: false, error: 'off' }, 404);
    const declared = Number(request.headers.get('content-length') ?? NaN);
    if (!Number.isFinite(declared) || declared > SNAPSHOT.maxBytes) return json({ ok: false, problem: 'too_big' }, 413);
    if ((request.headers.get('content-type') ?? '') !== 'image/png') return json({ ok: false, error: 'bad_request' }, 400);
    const body = Buffer.from(await request.arrayBuffer());
    if (body.length > SNAPSHOT.maxBytes) return json({ ok: false, problem: 'too_big' }, 413);
    const r = await saveSnapshot(sess.user.id, body);
    if (!r.ok) return json({ ok: false, problem: r.problem }, r.problem === 'rate' ? 429 : r.problem === 'unavailable' ? 503 : 422);
    return json({ ok: true, id: r.id });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[chart-snapshot]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}
