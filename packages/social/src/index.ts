// @helogen/social — social (copy) trading: strategies, investments, the copy engine and its maths. Server-side only.
export { SocialService, SOCIAL_LIMITS, type SocialConfig, type SocialCompliance, type SocialError, type Actor, type StrategyView, type Result } from './service.ts';
export { SocialRepo, type Strategy, type Investment, type CopyDealRow, type Settlement } from './repo.ts';
export { copyVolume, copyResult, fee, isoWeek, weekStart, strategyStats, hasTrackRecord, TRACK_RECORD, MAX_COPY_CENTILOTS, type StrategyStats } from './maths.ts';
