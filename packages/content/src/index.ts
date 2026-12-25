// @helogen/content — customer-facing texts and help articles, editable in the Admin CMS. Server-side only.
export { ContentService, CONTENT_MESSAGES, CONTENT_LOCALES, sectionOf, type ContentRow, type HistoryRow, type Query } from './service.ts';
// Dynamic platform (owner's brief, 2026-12-12): published look, menus, platform settings and announcements.
export { SiteConfigService, SCOPES, CONFIG_MESSAGES, type ConfigKind, type ConfigScope, type ConfigTypes, type LiveSet, type LiveEntry, type VersionRow, type PresetRow, type Outcome } from './site-config.ts';
export { DESIGN_FIELDS, DESIGN_GROUPS, FONT_CHOICES, SHIPPED_PRESETS, EMPTY_DESIGN, checkDesign, cleanValue, designOutput, hint as designHint, type DesignConfig, type DesignField, type DesignScope } from './design.ts';
export { checkNav, applyNav, checkSettings, homeSections, checkBanners, activeBanners, cleanText, cleanPath, HOME_SECTIONS, MAX_BANNERS, EMPTY_NAV, EMPTY_SETTINGS, EMPTY_BANNERS, type NavConfig, type NavCatalog, type NavItemSetting, type PlatformSettings, type HomeSection, type Announcement, type BannersConfig } from './menus.ts';
// Legal documents with versions and an admin approval step (owner's final brief, 2026-12-12).
export { LegalService, LEGAL_DOCS, LEGAL_NEXT, LEGAL_MESSAGES, cleanLegalInput, legalBlocks, isLegalSlug, type LegalSlug, type LegalLocale, type LegalStatus, type LegalVersion, type PublishedLegal } from './legal.ts';
export { TRADER_FEATURES, TRADER_LOCKED, TRADER_METHODS, EMPTY_TRADER, checkTrader, applyMethods, type TraderConfig, type TraderFeature, type MethodEdit } from './trader.ts';
