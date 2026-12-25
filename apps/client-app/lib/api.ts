// Shared guard for JSON route handlers: same-origin only, small JSON bodies, no caching.
import { assertSameOrigin } from './session';

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function guarded(request: Request, fn: (body: unknown) => Promise<Response>): Promise<Response> {
  try {
    await assertSameOrigin(request);
    const text = await request.text();
    if (text.length > 32_768) return json({ error: 'too_large' }, 413);
    let body: unknown = {};
    try { body = text ? JSON.parse(text) : {}; } catch { return json({ error: 'bad_json' }, 400); }
    return await fn(body);
  } catch (e) {
    if (e instanceof Response) return e;
    console.error('[api]', e instanceof Error ? e.message : 'error');
    return json({ error: 'server' }, 500);
  }
}
