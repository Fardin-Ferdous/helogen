/**
 * Live texts from the Admin CMS for this server. Every page and action that reads the language (currentLocale)
 * also refreshes the texts (at most one small database read every 3 seconds), so an edit shows within seconds.
 * Without a database (memory development mode) the shipped texts are used.
 */
import { ContentService } from '@helogen/content';
import { setContentOverrides, type ContentOverrides } from '@helogen/ui';
import { deps } from './deps';

const g = globalThis as typeof globalThis & { __helogenContent?: Promise<ContentService | null> };
export function contentService(): Promise<ContentService | null> {
  return (g.__helogenContent ??= deps().then((d) => (d.query ? new ContentService({ query: d.query }) : null)));
}

export async function liveContent(): Promise<ContentOverrides> {
  const s = await contentService();
  if (!s) return {};
  try {
    const o = await s.overrides();
    setContentOverrides(o);
    return o;
  } catch {
    return {}; // the database being briefly unavailable must not take the site down: last texts stay
  }
}
