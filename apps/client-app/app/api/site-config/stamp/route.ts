// The published-settings stamp (a short hash of the published version numbers), for LiveConfig. Public and harmless:
// it says only "something was published", never what. Cached by the server for 3 seconds like the settings.
import { NextResponse } from 'next/server';
import { siteView } from '@/lib/site-config';

export const dynamic = 'force-dynamic';
export async function GET() {
  const { stamp } = await siteView();
  return NextResponse.json({ stamp }, { headers: { 'cache-control': 'no-store' } });
}
