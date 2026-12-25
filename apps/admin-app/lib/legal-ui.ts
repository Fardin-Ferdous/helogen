// Shared labels for the Legal documents pages.
import type { Tone } from '@helogen/ui';
import type { LegalStatus } from '@helogen/content';

export const LEGAL_TONE: Record<LegalStatus, Tone> = { draft: 'neutral', in_review: 'pending', approved: 'info', published: 'success', superseded: 'neutral', withdrawn: 'error' };
export const LEGAL_LABEL: Record<LegalStatus, string> = { draft: 'Draft', in_review: 'In review', approved: 'Approved', published: 'Published', superseded: 'Replaced', withdrawn: 'Withdrawn' };
