// Shared labels for the Production readiness pages.
import type { Tone } from '@helogen/ui';
import { READINESS_LABEL, type ReadinessState } from '@helogen/config';

export const STATE_TONE: Record<ReadinessState, Tone> = {
  not_configured: 'neutral',
  awaiting_information: 'pending',
  configured: 'info',
  connection_verified: 'info',
  awaiting_external_approval: 'pending',
  awaiting_legal_verification: 'pending',
  ready_for_activation: 'success',
  active: 'success',
  failed: 'error',
  suspended: 'error',
};
export const stateLabel = (s: ReadinessState) => READINESS_LABEL[s];
export const when = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
export const ACTIVATION_LABEL = { automatic: 'Turns on by itself', admin: 'An admin turns it on', developer: 'Developer-controlled', none: 'Nothing to switch on' } as const;
