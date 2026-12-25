// Brand and other texts edited in the Admin CMS, for this server (same 3-second refresh as the customer site).
import { setContentOverrides, type ContentOverrides } from '@helogen/ui';
import { services } from './services';

export async function liveContent(): Promise<ContentOverrides> {
  try {
    const s = await services();
    if (!s) return {};
    const o = await s.content.overrides();
    setContentOverrides(o);
    return o;
  } catch { return {}; }
}
