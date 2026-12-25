import { guarded, json, buf } from '@/lib/api';
import { services } from '@/lib/services';

export async function POST(request: Request) {
  return guarded(request, async (b) => {
    const s = await services();
    if (!s) return json({ error: 'unavailable' }, 503);
    const r = await s.staff.enrollVerify(String(b.token ?? ''), String(b.challengeId ?? ''), { clientDataJSON: buf(b.clientDataJSON), attestationObject: buf(b.attestationObject) });
    return r.ok ? json({ ok: true }) : json({ error: r.message }, 400);
  });
}
