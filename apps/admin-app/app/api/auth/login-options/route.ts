import { guarded, json } from '@/lib/api';
import { services } from '@/lib/services';

export async function POST(request: Request) {
  return guarded(request, async () => {
    const s = await services();
    if (!s) return json({ error: 'unavailable' }, 503);
    return json(await s.staff.loginOptions());
  });
}
