// Saved chart layouts (flag terminal.layouts). GET lists the signed-in customer's own layouts; POST creates, updates,
// renames or deletes one of them. The customer is always the session's user; a layout id from the browser only picks
// among that customer's own rows. Same-origin only; the body is size-checked before it is parsed.
import { assertSameOrigin, currentUser } from '@/lib/session';
import { json } from '@/lib/api';
import { lookFlags } from '@/lib/look';
import { LAYOUT_BYTES_MAX } from '@/lib/terminal/workspace';
import { listLayouts, createLayout, updateLayout, renameLayout, deleteLayout, type WsProblem } from '@/lib/terminal/workspace-store';

const STATUS: Record<WsProblem, number> = { bad: 422, name_taken: 409, full: 409, missing: 404, rate: 429, unavailable: 503 };
const BODY_MAX = LAYOUT_BYTES_MAX + 4_096;

export async function GET(): Promise<Response> {
  const sess = await currentUser();
  if (!sess) return json({ ok: false, error: 'signed_out' }, 401);
  if (!lookFlags().isOn('terminal.layouts')) return json({ ok: false, error: 'off' }, 404);
  try {
    const r = await listLayouts(sess.user.id);
    return r.ok ? json({ ok: true, layouts: r.value }) : json({ ok: false, problem: r.problem }, STATUS[r.problem]);
  } catch (e) {
    console.error('[chart-layouts]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    await assertSameOrigin(request);
    const sess = await currentUser();
    if (!sess) return json({ ok: false, error: 'signed_out' }, 401);
    if (!lookFlags().isOn('terminal.layouts')) return json({ ok: false, error: 'off' }, 404);
    const declared = Number(request.headers.get('content-length') ?? NaN);
    if (!Number.isFinite(declared) || declared > BODY_MAX) return json({ ok: false, problem: 'too_big' }, 413);
    const text = await request.text();
    if (text.length > BODY_MAX) return json({ ok: false, problem: 'too_big' }, 413);
    let body: Record<string, unknown>;
    try { const v: unknown = JSON.parse(text); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('shape'); body = v as Record<string, unknown>; } catch { return json({ ok: false, error: 'bad_json' }, 400); }
    const uid = sess.user.id;
    const r = body.action === 'create' ? await createLayout(uid, body.name, body.data)
      : body.action === 'update' ? await updateLayout(uid, body.id, body.data)
      : body.action === 'rename' ? await renameLayout(uid, body.id, body.name)
      : body.action === 'delete' ? await deleteLayout(uid, body.id)
      : ({ ok: false, problem: 'bad' } as const);
    if (!r.ok) return json({ ok: false, problem: r.problem }, STATUS[r.problem]);
    return json({ ok: true, layout: r.value === true ? null : r.value });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[chart-layouts]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}
