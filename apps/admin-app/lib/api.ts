// JSON route guard: same-origin only, small bodies, no caching. Every route still checks staff itself.
import { assertSameOrigin } from './session';

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function guarded(request: Request, fn: (body: Record<string, unknown>) => Promise<Response>): Promise<Response> {
  try {
    await assertSameOrigin(request);
    const text = await request.text();
    if (text.length > 16_384) return json({ error: 'too_large' }, 413);
    let body: Record<string, unknown> = {};
    try { body = text ? JSON.parse(text) : {}; } catch { return json({ error: 'bad_json' }, 400); }
    return await fn(body && typeof body === 'object' ? body : {});
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[admin-api]', e instanceof Error ? e.message : 'error');
    return json({ error: 'server' }, 500);
  }
}
export const buf = (v: unknown) => Buffer.from(typeof v === 'string' ? v : '', 'base64url');
