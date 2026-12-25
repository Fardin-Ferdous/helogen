// Leaves for Google (or the demo Google page). Nothing changes here except a sealed 10-minute cookie on this browser.
import { redirect } from 'next/navigation';
import { google, keepAttempt } from '@/lib/google';
import { currentUser } from '@/lib/session';
import { identity } from '@/lib/identity';
import { homePath } from '@/lib/look';

const safeNext = (s: string | null) => (s && /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%]{0,200}$/.test(s) ? s : homePath());

export async function GET(request: Request): Promise<Response> {
  const g = google();
  if (!g) redirect('/login');
  const url = new URL(request.url);
  const intent = url.searchParams.get('intent') === 'link' ? 'link' : url.searchParams.get('intent') === 'reauth' ? 'reauth' : 'login';
  const next = safeNext(url.searchParams.get('next'));
  if (intent !== 'login') {
    const sess = await currentUser();
    if (!sess) redirect('/login');
    // Connecting Google is a security change: confirm it is you first (password or authenticator code).
    if (intent === 'link' && !(await identity()).hasRecentReauth(sess.session)) redirect('/security?google=reauth');
  } else if (await currentUser()) redirect(homePath());
  const { attempt, url: to } = g.start(intent, next);
  await keepAttempt(attempt);
  redirect(to);
}
