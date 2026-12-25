// The signed-in customer's own profile photo (flag profile.photo). GET shows it, POST replaces it (multipart, field
// "photo"), DELETE removes it. Always the session's own user: no id is taken from the browser. Same-origin only for
// changes; the size is checked before the body is read; the file's bytes decide what it is.
import { assertSameOrigin, currentUser } from '@/lib/session';
import { json } from '@/lib/api';
import { lookFlags } from '@/lib/look';
import { avatarFile, saveAvatar, removeAvatar } from '@/lib/avatar';
import { AVATAR } from '@/lib/avatar-file';

const MAX_BODY = AVATAR.maxBytes + 16 * 1024;

export async function GET(): Promise<Response> {
  const sess = await currentUser();
  if (!sess) return new Response('signed out', { status: 401 });
  if (!lookFlags().isOn('profile.photo')) return new Response('not found', { status: 404 });
  const f = await avatarFile(sess.user.id);
  if (!f) return new Response('not found', { status: 404 });
  // The address carries the version (?v=...), so the browser may keep it; private: never in a shared cache.
  return new Response(new Uint8Array(f), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline; filename="photo.jpg"' } });
}

export async function POST(request: Request): Promise<Response> {
  try {
    await assertSameOrigin(request);
    const sess = await currentUser();
    if (!sess) return json({ ok: false, error: 'signed_out' }, 401);
    if (!lookFlags().isOn('profile.photo')) return json({ ok: false, error: 'off' }, 404);
    const declared = Number(request.headers.get('content-length') ?? NaN);
    if (!Number.isFinite(declared) || declared > MAX_BODY) return json({ ok: false, problem: 'too_big' }, 413);
    if (!(request.headers.get('content-type') ?? '').startsWith('multipart/form-data')) return json({ ok: false, error: 'bad_request' }, 400);
    const form = await request.formData();
    const file = form.get('photo');
    if (!(file instanceof File) || form.getAll('photo').length !== 1) return json({ ok: false, error: 'bad_request' }, 400);
    if (file.size > AVATAR.maxBytes) return json({ ok: false, problem: 'too_big' }, 413);
    const r = await saveAvatar(sess.user.id, Buffer.from(await file.arrayBuffer()));
    if (!r.ok) return json({ ok: false, problem: r.problem }, r.problem === 'rate' ? 429 : r.problem === 'unavailable' ? 503 : 422);
    return json({ ok: true, version: r.version });
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[avatar]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  try {
    await assertSameOrigin(request);
    const sess = await currentUser();
    if (!sess) return json({ ok: false, error: 'signed_out' }, 401);
    if (!lookFlags().isOn('profile.photo')) return json({ ok: false, error: 'off' }, 404);
    return (await removeAvatar(sess.user.id)) ? json({ ok: true }) : json({ ok: false, problem: 'unavailable' }, 503);
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[avatar]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}
