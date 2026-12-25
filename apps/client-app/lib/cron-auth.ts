// The scheduler proves itself with "Authorization: Bearer <CRON_SECRET>". No secret set = nobody may run the job.
import { createHash, timingSafeEqual } from 'node:crypto';
const h = (s: string) => createHash('sha256').update(s).digest();
export function cronAllowed(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  return timingSafeEqual(h(header), h(`Bearer ${secret}`));
}
