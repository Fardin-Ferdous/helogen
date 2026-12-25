import { guarded, json } from '@/lib/api';
import { services } from '@/lib/services';

export async function POST(request: Request) {
  return guarded(request, async (b) => {
    const s = await services();
    if (!s) return json({ error: 'unavailable' }, 503);
    const r = await s.staff.enrollOptions(String(b.token ?? ''));
    return r.ok ? json(r) : json({ error: r.message }, 400);
  });
}
