import { identity } from '@/lib/identity';
import { readCookie, clearCookie, setSessionCookie, requestContext } from '@/lib/session';
import { guarded, json } from '@/lib/api';
import { homePath } from '@/lib/look';

export async function POST(request: Request) {
  return guarded(request, async (body) => {
    const challenge = await readCookie('passkey');
    await clearCookie('passkey');
    if (!challenge) return json({ error: 'expired' }, 400);
    const r = await (await identity()).finishPasskeyLogin(challenge, body, await requestContext());
    if (r.status === 'rate_limited') return json({ error: 'limited' }, 429);
    if (r.status !== 'ok') return json({ error: 'failed' }, 401);
    await setSessionCookie(r.session.token, r.session.maxAgeSeconds);
    return json({ next: homePath() });
  });
}
