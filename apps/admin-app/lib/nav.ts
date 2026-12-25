// The staff panel menu: every page there is, the permission it needs, and its group. Developer-controlled: the
// Menus page (navigation.manage) can hide, reorder and rename these entries and hide them from roles, never add one
// or show an entry to someone whose permission does not allow it (the menu is filtered by permission first).
import type { Permission } from '@helogen/staff';
import { ROLES } from '@helogen/staff';
import type { NavCatalog } from '@helogen/content';

export type Item = { href: string; label: string; perm?: Permission };
export const GROUPS: { label: string; items: Item[] }[] = [
  { label: 'Overview', items: [
    { href: '/', label: 'Overview' },
    { href: '/approvals', label: 'Approvals' },
  ] },
  { label: 'Money', items: [
    { href: '/deposits', label: 'Deposits', perm: 'deposits.view' },
    { href: '/withdrawals', label: 'Withdrawals', perm: 'withdrawals.approve' },
    { href: '/withdrawal-history', label: 'Withdrawal history', perm: 'withdrawals.approve' },
    { href: '/payouts', label: 'Payouts', perm: 'withdrawals.approve' },
    { href: '/payout-batches', label: 'Pay by hand', perm: 'withdrawals.approve' },
    { href: '/withdrawal-limits', label: 'Withdrawal limits', perm: 'payments.settings' },
    { href: '/withdrawal-fees', label: 'Withdrawal fees', perm: 'payments.settings' },
    { href: '/wallet', label: 'Deposit wallet', perm: 'payments.settings' },
    { href: '/providers', label: 'Payment providers', perm: 'payments.settings' },
  ] },
  { label: 'Trading', items: [
    { href: '/account-types', label: 'Account types', perm: 'pricing.edit' },
    { href: '/pricing', label: 'Pricing groups', perm: 'pricing.edit' },
    { href: '/specs', label: 'Contract specs', perm: 'pricing.edit' },
    { href: '/sessions', label: 'Trading hours', perm: 'pricing.edit' },
    { href: '/swaps', label: 'Swaps', perm: 'pricing.edit' },
  ] },
  { label: 'Dealing', items: [
    { href: '/positions', label: 'Open trades', perm: 'positions.view' },
    { href: '/exposure', label: 'Exposure', perm: 'positions.view' },
    { href: '/routing', label: 'A/B book', perm: 'positions.view' },
    { href: '/bridge', label: 'MT4/MT5 bridge', perm: 'positions.view' },
  ] },
  { label: 'Reports', items: [
    { href: '/kpis', label: 'KPIs', perm: 'reports.view' },
    { href: '/income', label: 'Broker income', perm: 'reports.view' },
    { href: '/income-risk', label: 'Income and risk', perm: 'reports.view' },
    { href: '/money-report', label: 'Money in and out', perm: 'reports.view' },
    { href: '/regulatory', label: 'Regulator reports', perm: 'regulatory.reports' },
  ] },
  { label: 'Customers', items: [
    { href: '/customers', label: 'Customers', perm: 'customers.view' },
    { href: '/verifications', label: 'Verifications (NID)', perm: 'kyc.documents' },
    { href: '/support', label: 'Support', perm: 'support.tickets' },
    { href: '/aml', label: 'AML cases', perm: 'aml.cases' },
    { href: '/referrals', label: 'Invite rewards', perm: 'referrals.review' },
    { href: '/partners', label: 'Partners', perm: 'partners.manage' },
    { href: '/materials', label: 'Materials', perm: 'partners.manage' },
    { href: '/campaigns', label: 'Campaigns', perm: 'partners.manage' },
    { href: '/ib-report', label: 'IB report', perm: 'partners.manage' },
    { href: '/copy-trading', label: 'Copy trading', perm: 'copy.view' },
  ] },
  { label: 'System', items: [
    { href: '/exports', label: 'Data exports', perm: 'exports.request' },
    { href: '/switches', label: 'Emergency switches', perm: 'switches.request' },
    { href: '/content', label: 'Website content', perm: 'content.edit' },
    { href: '/design', label: 'Design Studio', perm: 'design.edit' },
    { href: '/navigation', label: 'Menus', perm: 'navigation.manage' },
    { href: '/site-settings', label: 'Website settings', perm: 'settings.manage' },
    { href: '/trader-section', label: 'Trader section', perm: 'settings.manage' },
    { href: '/announcements', label: 'Announcements', perm: 'banners.manage' },
    { href: '/notifications', label: 'Customer messages', perm: 'content.edit' },
    { href: '/markets', label: 'Markets & prices', perm: 'markets.pause' },
    { href: '/integrations', label: 'API integrations', perm: 'integrations.manage' },
    { href: '/readiness', label: 'Production readiness', perm: 'readiness.manage' },
    { href: '/legal', label: 'Legal documents', perm: 'legal.edit' },
    { href: '/crypto-assets', label: 'Crypto assets', perm: 'payments.settings' },
    { href: '/asset-marks', label: 'Asset marks', perm: 'design.edit' },
    { href: '/staff', label: 'Staff', perm: 'staff.manage' },
    { href: '/audit', label: 'Audit log', perm: 'audit.view' },
  ] },
];

export const STAFF_NAV_CATALOG: NavCatalog = {
  groups: GROUPS.map((g) => g.label),
  items: GROUPS.flatMap((g) => g.items.map((i) => i.href)),
  // Always shown: the overview, approvals and the Menus page itself (so it can never be hidden away by mistake).
  locked: ['/', '/approvals', '/navigation'],
  roles: ROLES,
  labels: true,
};
