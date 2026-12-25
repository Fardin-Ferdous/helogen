import { identity } from '@/lib/identity';
import { currentUser, setShortCookie } from '@/lib/session';
import { guarded, json } from '@/lib/api';

export async function POST(request: Request) {
  return guarded(request, async () => {
    const sess = await currentUser();
    if (!sess) return json({ error: 'signed_out' }, 401);
    const r = await (await identity()).beginPasskeyRegistration(sess);
    if (!r.ok) return json({ error: 'reauth' }, 403);
    await setShortCookie('passkey', r.challenge, 300);
    return json({ challenge: r.challenge, rp: r.rp, user: r.user, excludeCredentials: r.excludeCredentials });
  });
}
