// Liveness check for load balancers. Reveals nothing about internals.
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(
    { status: 'ok', version: env.APP_VERSION },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
