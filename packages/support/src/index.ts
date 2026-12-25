// @helogen/support — support (tickets, chat, help centre, support PIN) and growth (invites, partners). Server-side only.
export { SupportService, SUPPORT_LIMITS, ticketRef, type SupportConfig, type SupportError, type Ticket, type Message, type CustomerActor, type StaffActor, type Result } from './service.ts';
export { SupportRepo, TICKET_CATEGORIES, type TicketCategory, type TicketStatus, type TicketChannel } from './repo.ts';
export { GrowthService, GROWTH_RULES, clientNumber, type GrowthConfig, type GrowthError, type FriendView, type ClientView } from './growth.ts';
export { GrowthRepo, BLOCKING_SIGNALS, type ReferralRow, type PartnerRow, type Signal, type ReferralStatus, type PartnerPlan } from './growth-repo.ts';
export { KB, KB_CATEGORIES, searchKb, kbArticle, kbDefaults, liveKb, type KbArticle, type KbCategory, type KbLocale } from './kb.ts';
export { cleanMessage, cleanLine, cleanWebsite, checkPin, newInviteCode, MESSAGE_MAX } from './text.ts';
export { ibLevelSections, MAX_IB_LEVELS, MAX_SHARE_BP } from './levels.ts';
export { partnerPlanSections, parseRates, ratesText, rateText, PLAN_KINDS, PLAN_KIND_NAMES, type PlanKind } from './plans.ts';
export { MarketingService, imageInfo, MARKETING, CAMPAIGN_CODE, type AssetView, type CampaignView, type StaffCampaignView, type BannerMime } from './marketing.ts';
export { cleanIbFilter, ibReport, ibReportCsv, usd, lotsText, IB_REPORT_MAX_DAYS, IB_CSV_MAX, type IbFilter, type IbLine, type IbStatusFilter } from './ib-report.ts';
