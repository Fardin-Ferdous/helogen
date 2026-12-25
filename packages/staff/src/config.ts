/**
 * Back-office roles, what each may do, and the approval rules. Change here only (and the tests).
 *
 * Least privilege: support sees customers with personal data masked; compliance sees verification data
 * and works AML cases; finance handles money; admin runs the office and may do everything the others do.
 * Owner, 2026-12-13: one account per role. Anything sensitive that finance, compliance or support asks for
 * happens only after an ADMIN approves it; what an admin asks for happens at once. The database checks both.
 */
export const ROLES = ['support', 'compliance', 'finance', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  'customers.view': ['support', 'compliance', 'finance', 'admin'],
  'customers.personal': ['compliance', 'admin'],           // unmasked name, address, phone, documents
  'customers.browse': ['admin'],                           // the newest-customers list; everyone else searches exactly (owner, 2026-12-15)
  'kyc.documents': ['compliance', 'admin'],
  'aml.cases': ['compliance', 'admin'],
  'withdrawals.approve': ['finance', 'admin'],
  'adjustments.request': ['finance', 'admin'],
  'exports.request': ['compliance', 'admin'],
  'switches.request': ['finance', 'compliance', 'admin'],
  'staff.manage': ['admin'],
  'audit.view': ['admin', 'compliance'],
  // Phase 9
  'support.tickets': ['support', 'compliance', 'admin'],    // read and answer tickets and chats
  'support.pin': ['support', 'admin'],                      // check a caller's support PIN (never see it)
  'referrals.review': ['compliance', 'admin'],              // decide invite rewards in review
  'partners.manage': ['compliance', 'admin'],      // approve / suspend partners, set their rate
  'copy.view': ['support', 'compliance', 'finance', 'admin'], // copy-trading overview (read only)
  // Phase 10
  'content.edit': ['admin'],                       // every customer-facing text, help articles and the brand names
  'markets.edit': ['admin'],                       // symbols, price provider, markup / minimum spread, symbol on/off and trading mode
  'markets.pause': ['admin', 'finance'],           // pause / resume all trading at once (emergency; needs a reason)
  // Payments (owner, 2026-12-08)
  'payments.settings': ['admin', 'finance'],       // see and ASK to change the deposit address and payment providers (an admin approves)
  'deposits.view': ['finance', 'compliance', 'admin'], // deposit list and filters
  'deposits.review': ['finance', 'admin'],                  // approve / reject manual bank and e-wallet deposits
  // Platform brief (2026-12-08). Default chosen: admin + finance (listed in REPORT.md defaults).
  'pricing.edit': ['admin', 'finance'],            // see and ASK to change account types, pricing groups, specs, sessions, swap (an admin approves)
  'reports.view': ['admin', 'finance'],            // broker income and business reports (read only). Default chosen: admin + finance.
  'positions.view': ['admin', 'finance'],          // dealing desk: every open trade, exposure; ASK to close a trade (an admin approves). Default chosen.
  // Step 27. Default chosen: finance, compliance and admin (listed in REPORT.md defaults).
  'regulatory.reports': ['finance', 'compliance', 'admin'], // make and download reconciliation and regulator reports (stored, never changed)
  // API integrations (owner, 2026-12-12): only admins see the outside services and ASK to change a key (an admin approves).
  'integrations.manage': ['admin'],
  // Dynamic platform (owner's brief, 2026-12-12). Presentation only: none of these reach money, trades, customer
  // security data or the developer-controlled switches (real trading, customer-to-customer transfers).
  // Defaults chosen (listed in REPORT.md): admins edit and publish; compliance may read the published history.
  'design.edit': ['admin'],                        // Design Studio: change the look, save drafts and saved looks (presets)
  'design.publish': ['admin'],                     // put a design live, restore an earlier version
  'navigation.manage': ['admin'],                  // hide / reorder / rename existing menu entries (never add one)
  'settings.manage': ['admin'],                    // contact details, home page sections
  'banners.manage': ['admin'],                     // announcements shown to customers or staff
  'config.history': ['admin', 'compliance'],       // read every published version (who, when, what)
  // Production readiness and legal documents (owner's final brief, 2026-12-12). Defaults chosen (listed in REPORT.md):
  // readiness holds bank details and company records, so admins only; legal texts are written by admin
  // or compliance, approved by an admin (owner, 2026-12-13; the database checks it) and published by an admin.
  'readiness.manage': ['admin'],                   // see the readiness centre, upload proof, run checks, sign off (an admin's sign-off counts at once)
  'legal.edit': ['admin', 'compliance'],           // write drafts of legal texts and send them for review
  'legal.approve': ['admin'],                      // approve or send back a draft (an admin, their own drafts included)
  'legal.publish': ['admin'],                      // publish an approved text, withdraw a published one
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export type ApprovalKind = 'balance_adjustment' | 'data_export' | 'kill_switch' | 'role_change' | 'payment_settings' | 'trading_settings' | 'position_close' | 'integration_settings' | 'readiness_verify' | 'customer_control';

/** Who approves anything sensitive: an active admin (the database checks it too). */
export const APPROVER: readonly Role[] = ['admin'];
/**
 * Who may ask for each sensitive change. An admin's request takes effect at once; anyone else's waits for an admin.
 * (`approve` is the same for every kind: kept per kind so a future rule can differ without touching the screens.)
 */
export const APPROVAL_RULES: Record<ApprovalKind, { request: readonly Role[]; approve: readonly Role[] }> = {
  balance_adjustment: { request: ['finance', 'admin'], approve: APPROVER },
  data_export: { request: ['compliance', 'admin'], approve: APPROVER },
  kill_switch: { request: ['finance', 'compliance', 'admin'], approve: APPROVER },
  role_change: { request: ['admin'], approve: APPROVER },
  // Where customers' money goes (deposit address, bank details, payment providers).
  payment_settings: { request: ['admin', 'finance'], approve: APPROVER },
  // What customers pay (spreads, commissions, leverage, fees, limits, ...); partner plans and IB levels too.
  trading_settings: { request: ['admin', 'finance', 'compliance'], approve: APPROVER },
  // Closing a customer's trade realises their result with real money (Step 8 dealing desk).
  position_close: { request: ['admin', 'finance'], approve: APPROVER },
  // Outside-service keys (SMS, email, prices, sign-in, ...) decide where customer data goes.
  integration_settings: { request: ['admin'], approve: APPROVER },
  // An admin confirms that outside proof (licence, bank letter, agreement, pen-test report) was checked.
  readiness_verify: { request: ['admin'], approve: APPROVER },
  // One customer's sign-in, trading accounts or copy strategy (owner, 2026-12-15). Who may ask for which action:
  // CUSTOMER_ACTIONS below (the staff service checks it before anything is saved).
  customer_control: { request: ['support', 'compliance', 'finance', 'admin'], approve: APPROVER },
};

/**
 * Customer controls (owner, 2026-12-15) and who may ask for each. Support only protects (lock, sign out everywhere);
 * compliance also unlocks, removes 2-step sign-in (lost phone) and closes copy strategies; finance changes trading
 * accounts. An admin approves every one (or acts at once). Defaults chosen; listed in REPORT.md.
 */
export const CUSTOMER_ACTIONS = {
  lock: ['support', 'compliance', 'admin'],
  sign_out: ['support', 'compliance', 'admin'],
  unlock: ['compliance', 'admin'],
  reset_two_step: ['compliance', 'admin'],
  leverage: ['finance', 'admin'],
  archive_account: ['finance', 'admin'],
  reinstate_account: ['finance', 'admin'],
  close_strategy: ['compliance', 'admin'],
} as const satisfies Record<string, readonly Role[]>;
export type CustomerAction = keyof typeof CUSTOMER_ACTIONS;
export const isCustomerAction = (a: unknown): a is CustomerAction => typeof a === 'string' && Object.prototype.hasOwnProperty.call(CUSTOMER_ACTIONS, a);
/** Compliance asks only for partner changes (it manages partners); every other trading setting is admin or finance. */
export const COMPLIANCE_SECTIONS: readonly string[] = ['ib_level_splits', 'partner_plans'];

export const SWITCH_KEYS = ['pause_withdrawals', 'pause_deposits', 'pause_transfers', 'read_only_mode', 'pause_copy_trading'] as const;
export type SwitchKey = (typeof SWITCH_KEYS)[number];

export const STAFF_SESSION = {
  idleMs: 15 * 60_000,       // stricter than customers
  maxMs: 8 * 60 * 60_000,    // one working day
  enrollMs: 24 * 60 * 60_000,
  devLoginMs: 10 * 60_000,
  challengeMs: 5 * 60_000,
} as const;

/** Balance adjustments larger than this are refused outright (must be done as several reviewed steps). */
export const MAX_ADJUSTMENT_MINOR = 1_000_000n; // 10,000.00
export const SWITCH_HOURS = 24;              // an emergency pause ends by itself unless renewed
export const EXPORT_MINUTES = 30;            // an approved export can be downloaded once within this time
