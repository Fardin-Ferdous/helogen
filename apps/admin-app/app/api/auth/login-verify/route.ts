import { guarded, json, buf } from '@/lib/api';
import { services } from '@/lib/services';
import { startStaffSession, requestInfo } from '@/lib/session';

export async function POST(request: Request) {
  return guarded(request, async (b) => {
    const s = await services();
    if (!s) return json({ error: 'unavailable' }, 503);
    const r = await s.staff.loginVerify(String(b.challengeId ?? ''), { credentialId: String(b.credentialId ?? ''), clientDataJSON: buf(b.clientDataJSON), authenticatorData: buf(b.authenticatorData), signature: buf(b.signature) }, await requestInfo());
    if (!r.ok) return json({ error: r.message }, 401);
    const wrong = await startStaffSession(r.token);
    if (wrong) return json({ error: wrong }, 403);
    return json({ ok: true });
  });
}
