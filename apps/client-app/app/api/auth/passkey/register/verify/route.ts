import { identity } from '@/lib/identity';
import { currentUser, readCookie, clearCookie } from '@/lib/session';
import { guarded, json } from '@/lib/api';

export async function POST(request: Request) {
  return guarded(request, async (body) => {
    const sess = await currentUser();
    if (!sess) return json({ error: 'signed_out' }, 401);
    const challenge = await readCookie('passkey');
    await clearCookie('passkey');
    if (!challenge) return json({ error: 'expired' }, 400);
    const r = await (await identity()).finishPasskeyRegistration(sess, challenge, body);
    return r.ok ? json({ ok: true }) : json({ error: r.message }, 400);
  });
}
