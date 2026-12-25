// Published legal texts for the customer site (written and approved on the staff portal's Legal documents page).
import { LegalService } from '@helogen/content';
import { deps } from './deps';

const g = globalThis as typeof globalThis & { __helogenLegal?: Promise<LegalService | null> };
export function legalService(): Promise<LegalService | null> {
  return (g.__helogenLegal ??= deps().then((d) => (d.query ? new LegalService({ query: d.query }) : null)));
}
