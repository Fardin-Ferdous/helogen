// The signed-in customer's chart pins and favourites (flag terminal.layouts): pinned frames, favourite drawing tools
// and indicators, time zone, session breaks. Always the session's own user; same-origin only for changes.
import { currentUser } from '@/lib/session';
import { json, guarded } from '@/lib/api';
import { lookFlags } from '@/lib/look';
import { getPrefs, savePrefs } from '@/lib/terminal/workspace-store';

export async function GET(): Promise<Response> {
  const sess = await currentUser();
  if (!sess) return json({ ok: false, error: 'signed_out' }, 401);
  if (!lookFlags().isOn('terminal.layouts')) return json({ ok: false, error: 'off' }, 404);
  try {
    const r = await getPrefs(sess.user.id);
    return r.ok ? json({ ok: true, prefs: r.value }) : json({ ok: false, problem: r.problem }, 503);
  } catch (e) {
    console.error('[chart-prefs]', e instanceof Error ? e.message : 'error');
    return json({ ok: false, error: 'server' }, 500);
  }
}

export async function PUT(request: Request): Promise<Response> {
  return guarded(request, async (body) => {
    const sess = await currentUser();
    if (!sess) return json({ ok: false, error: 'signed_out' }, 401);
    if (!lookFlags().isOn('terminal.layouts')) return json({ ok: false, error: 'off' }, 404);
    const r = await savePrefs(sess.user.id, (body as { prefs?: unknown }).prefs);
    return r.ok ? json({ ok: true }) : json({ ok: false, problem: r.problem }, r.problem === 'bad' ? 422 : r.problem === 'rate' ? 429 : 503);
  });
}
