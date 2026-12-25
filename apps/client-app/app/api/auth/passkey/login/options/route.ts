import { identity } from '@/lib/identity';
import { setShortCookie, requestContext } from '@/lib/session';
import { guarded, json } from '@/lib/api';

export async function POST(request: Request) {
  return guarded(request, async () => {
    const opt = await (await identity()).beginPasskeyLogin(await requestContext());
    if (!opt.ok) return json({ error: 'limited' }, 429);
    await setShortCookie('passkey', opt.challenge, 300);
    return json({ challenge: opt.challenge, rpId: opt.rpId, timeoutMs: opt.timeoutMs });
  });
}
