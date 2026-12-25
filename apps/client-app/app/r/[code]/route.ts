// Partner tracking link (Step 21): counts the click (hashed visitor, no IP stored), remembers the campaign for 30 days
// in an HttpOnly cookie and sends the visitor to sign up with the partner's code. Unknown or closed links go to the
// sign-up page with no code, so a link never tells whether it exists.
import { NextResponse } from 'next/server';
import { env } from '@/lib/env';
import { requestContext, setCampaignCookie } from '@/lib/session';
import { supportServices } from '@/lib/support';
import { controls } from '@/lib/controls';

export async function GET(_request: Request, { params }: { params: Promise<{ code: string }> }): Promise<Response> {
  const { code } = await params;
  const to = new URL('/signup', env.WEB_ORIGIN);
  const s = controls().flags.isOn('partners.marketing') ? await supportServices() : null;
  if (s) {
    try {
      const hit = await s.marketing.click(code, (await requestContext()).ip);
      if (hit) {
        to.searchParams.set('ref', hit.partnerCode);
        await setCampaignCookie(hit.campaignCode);
      }
    } catch { /* a counting problem never blocks the visitor */ }
  }
  const res = NextResponse.redirect(to, 302);
  res.headers.set('cache-control', 'no-store');
  res.headers.set('referrer-policy', 'no-referrer');
  return res;
}
