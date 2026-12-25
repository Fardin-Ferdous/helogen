/**
 * Production readiness (owner's final brief, 2026-12-12): everything the company must supply or prove before launch,
 * in 16 sections (15 categories + trading terminal and execution), and the state each one is in.
 *
 * Where the data lives: keys and company facts are integration slots (integrations.ts): encrypted, an admin approves
 * every change. Documents, automatic check results and the two-admin "proof checked" sign-offs are in the
 * readiness_* tables (migration 0050). This file is pure: the admin app gathers the facts, readinessState() decides.
 *
 * Honesty rules (from the brief):
 *  - A value being typed in never makes anything "verified". Outside proof (licence, agreements, legal review) needs a
 *    two-admin sign-off, and the sign-off falls away when the values change afterwards.
 *  - Money and trading connections (payments, MetaTrader, liquidity) are switched on by the developer in the server
 *    settings after sign-off, never from the staff panel.
 *  - A connection that is not built yet is said to be not built; nothing is simulated.
 */

export type ReadinessState =
  | 'not_configured' | 'awaiting_information' | 'configured' | 'connection_verified' | 'awaiting_external_approval'
  | 'awaiting_legal_verification' | 'ready_for_activation' | 'active' | 'failed' | 'suspended';

export const READINESS_STATES: readonly ReadinessState[] = [
  'not_configured', 'awaiting_information', 'configured', 'connection_verified', 'awaiting_external_approval',
  'awaiting_legal_verification', 'ready_for_activation', 'active', 'failed', 'suspended',
];

export const READINESS_LABEL: Record<ReadinessState, string> = {
  not_configured: 'Not configured',
  awaiting_information: 'Awaiting information',
  configured: 'Configured',
  connection_verified: 'Connection verified',
  awaiting_external_approval: 'Awaiting external approval',
  awaiting_legal_verification: 'Awaiting legal verification',
  ready_for_activation: 'Ready for activation',
  active: 'Active',
  failed: 'Failed',
  suspended: 'Suspended',
};

/** Who switches the feature on once everything is ready. */
export type Activation = 'automatic' | 'admin' | 'developer' | 'none';
/** Outside proof that an admin must confirm: none, an outside approval (regulator, provider, LP), or a legal review. */
export type Verification = 'none' | 'external' | 'legal';

export interface ReadinessDocKind { kind: string; label: string; required: boolean; expires: boolean }
export interface ReadinessCategory {
  id: string;
  n: number;
  title: string;
  /** Why it matters, in one or two plain sentences. */
  why: string;
  /** Integration slots this section uses, and the fields of each that readiness needs (beyond the slot's own rules). */
  slots: { id: string; need: readonly string[] }[];
  documents: readonly ReadinessDocKind[];
  verification: Verification;
  /** Automatic checks the admin app can run (ids in apps/admin-app/lib/readiness.ts). */
  checks: readonly string[];
  activation: Activation;
  activationNote: string;
  /** False while the connection code waits for the provider to be chosen (vendor slots). */
  connectorBuilt: boolean;
  /** Exactly what the owner must supply, in plain words. */
  inputs: readonly string[];
  /** Other pages that manage part of this section. */
  links?: readonly { href: string; label: string }[];
}

const DOC = (kind: string, label: string, required = true, expires = false): ReadinessDocKind => ({ kind, label, required, expires });

export const READINESS: readonly ReadinessCategory[] = [
  {
    id: 'licence', n: 1, title: 'Broker licence and regulator',
    why: 'Helogen may only offer trading under a valid licence. Customers and banks will ask for it.',
    slots: [{ id: 'broker_licence', need: ['licenceNumber', 'legalEntity', 'regulator', 'country', 'jurisdiction', 'expiresOn'] }],
    documents: [DOC('licence_certificate', 'Licence certificate', true, true), DOC('regulator_letter', 'Regulator approval letter', false)],
    verification: 'external', checks: ['licence_expiry'], activation: 'none', connectorBuilt: true,
    activationNote: 'An admin confirms the licence against the regulator\'s public register.',
    inputs: ['Licence number and class', 'Licensed company\'s legal name', 'Regulator, country and jurisdiction', 'Issue and expiry dates', 'Link to the regulator\'s public register entry', 'Licence certificate (PDF or image)'],
  },
  {
    id: 'company', n: 2, title: 'Company and client-money banking',
    why: 'Customer money must sit in a separate client account, never mixed with the company\'s own money.',
    slots: [
      { id: 'company_registration', need: ['registeredName', 'registrationNumber', 'country', 'registeredAddress'] },
      { id: 'bank_client_funds', need: ['bankName', 'accountName', 'accountNumber', 'currency'] },
      { id: 'bank_operating', need: ['bankName', 'accountName', 'accountNumber', 'currency'] },
    ],
    documents: [DOC('incorporation_certificate', 'Certificate of incorporation'), DOC('segregation_letter', 'Bank letter: client money account (segregated)')],
    verification: 'external', checks: [], activation: 'none', connectorBuilt: true,
    activationNote: 'An admin confirms the bank letter shows a segregated client account.',
    inputs: ['Registered company name, number, country and address', 'Client money account: bank, account name, number, SWIFT, currency', 'Operating account: bank, account name, number, currency', 'Certificate of incorporation', 'Bank letter confirming the client account is segregated'],
  },
  {
    id: 'payments', n: 3, title: 'Payment and payout providers',
    why: 'Automatic deposits and payouts need a merchant account with each provider. Until then staff check every payment by hand.',
    slots: [
      { id: 'card_payments', need: ['merchantId', 'apiSecret', 'webhookSecret', 'mode'] },
      { id: 'bkash', need: ['username', 'password', 'appKey', 'appSecret', 'mode'] },
      { id: 'nagad', need: ['merchantId', 'merchantNumber', 'pgPublicKey', 'merchantPrivateKey', 'mode'] },
      { id: 'bank_gateway', need: ['bankName', 'merchantId', 'apiKey', 'mode'] },
      { id: 'payouts', need: ['apiUrl', 'apiKey', 'apiSecret'] },
    ],
    documents: [DOC('merchant_agreement', 'Merchant agreement', false)],
    verification: 'external', checks: [], activation: 'developer', connectorBuilt: false,
    activationNote: 'Developer-controlled. After the provider\'s sandbox passes (signature checks, duplicates, refunds, reconciliation), the developer switches it on in the server settings.',
    inputs: ['Which providers you signed with (card, bKash, Nagad, bank)', 'Each one\'s merchant ID, API key and secret, webhook signing secret', 'Sandbox keys first, production keys after the sandbox passes', 'Callback addresses to give the provider (from your domains)', 'Signed merchant agreements'],
    links: [{ href: '/providers', label: 'Payment providers (manual deposits)' }],
  },
  {
    id: 'wallet', n: 4, title: 'MetaMask company wallet',
    why: 'MetaMask deposits go straight to the company\'s public wallet address. Only the public address is ever entered here.',
    slots: [],
    documents: [DOC('wallet_ownership', 'Proof the company controls the wallet (signed message)', false)],
    verification: 'external', checks: ['wallet_onchain'], activation: 'admin', connectorBuilt: true,
    activationNote: 'Deposits start once an admin sets the address on Deposit wallet. Never type a seed phrase or private key anywhere in the staff panel.',
    inputs: ['The company wallet\'s PUBLIC address (0x...)', 'Which networks to accept (Ethereum, BNB Chain, Polygon, Arbitrum, Base, OP)', 'Who holds the keys (hardware wallet or multisig), kept outside this system'],
    links: [{ href: '/wallet', label: 'Deposit wallet' }, { href: '/crypto-assets', label: 'Crypto assets and networks' }],
  },
  {
    id: 'mt5', n: 5, title: 'MT5 server licence and Manager API',
    why: 'Copying accounts, balances and trades to MetaTrader 5 needs a MetaQuotes licence (or a white label) and Manager API access.',
    slots: [{ id: 'mt_bridge', need: ['apiUrl', 'login', 'apiKey', 'serverName', 'serverAddress', 'whiteLabel', 'environment'] }],
    documents: [DOC('mt5_licence', 'MetaQuotes licence or white-label agreement', true, true)],
    verification: 'external', checks: [], activation: 'developer', connectorBuilt: false,
    activationNote: 'Developer-controlled and off until licensed. The bridge connection is written against your server\'s Manager API and tested on a demo server first.',
    inputs: ['MetaQuotes licence or white-label agreement', 'MT5 server name, address (host:port) and server ID', 'Manager API login, password and bridge address', 'Demo server details for testing first'],
    links: [{ href: '/bridge', label: 'MT4/MT5 bridge' }],
  },
  {
    id: 'lp', n: 6, title: 'Liquidity provider (FIX / API)',
    why: 'A-book trades are passed to a liquidity provider. Without one, Helogen is the other side of every trade (B-book).',
    slots: [{ id: 'liquidity', need: ['lpName', 'agreementRef', 'fixHost', 'senderCompId', 'targetCompId', 'fixPassword', 'environment'] }],
    documents: [DOC('lp_agreement', 'Signed LP agreement')],
    verification: 'external', checks: [], activation: 'developer', connectorBuilt: false,
    activationNote: 'Developer-controlled. The FIX session is built and certified on the LP\'s UAT environment first. No liquidity is ever simulated.',
    inputs: ['LP name and signed agreement', 'FIX host:port, SenderCompID, TargetCompID, password (UAT first, then production)', 'Instruments and trading sessions covered'],
    links: [{ href: '/routing', label: 'A/B book rules' }],
  },
  {
    id: 'feed', n: 7, title: 'Price feed',
    why: 'Forex, metals, energy and index prices need a paid feed. Crypto prices come from free public sources today.',
    slots: [{ id: 'tradermade', need: ['apiKey'] }, { id: 'price_feed_contract', need: ['provider', 'plan', 'assetClasses'] }],
    documents: [DOC('feed_contract', 'Feed contract or plan invoice', false)],
    verification: 'none', checks: ['feed_live'], activation: 'automatic', connectorBuilt: true,
    activationNote: 'Turns on by itself once the key is saved. Stale prices stop trading on that symbol automatically.',
    inputs: ['Paid feed provider and plan (TraderMade is built in)', 'API key', 'Which asset classes and symbols the plan covers'],
    links: [{ href: '/markets', label: 'Markets and prices' }, { href: '/integrations', label: 'API integrations' }],
  },
  {
    id: 'kyc', n: 8, title: 'NID, KYC, PEP and sanctions',
    why: 'Every customer is checked before real trading. Today compliance checks NIDs by hand and the UN sanctions list runs automatically.',
    slots: [{ id: 'nid_check', need: ['apiUrl', 'apiKey'] }, { id: 'pep_screening', need: ['apiUrl', 'apiKey'] }, { id: 'liveness', need: ['apiUrl', 'apiKey'] }, { id: 'adverse_media', need: ['apiUrl', 'apiKey'] }],
    documents: [DOC('kyc_vendor_agreement', 'KYC vendor agreement', false)],
    verification: 'external', checks: [], activation: 'developer', connectorBuilt: false,
    activationNote: 'Results always go to a compliance officer. Nothing is approved automatically.',
    inputs: ['NID verification company and API keys', 'PEP and adverse-media screening company and keys', 'Selfie liveness company and keys'],
    links: [{ href: '/verifications', label: 'Verifications (NID)' }],
  },
  {
    id: 'messaging', n: 9, title: 'SMS and email delivery',
    why: 'Sign-in codes, alerts and money messages. Email also needs SPF, DKIM and DMARC records so it is not marked as spam.',
    slots: [{ id: 'sms', need: ['apiKey', 'senderId'] }, { id: 'email', need: ['apiKey', 'from'] }],
    documents: [],
    verification: 'none', checks: ['email_key', 'email_dns'], activation: 'automatic', connectorBuilt: true,
    activationNote: 'Turns on by itself once the keys are saved and the server setting picks the provider (SMS_PROVIDER, MAIL_PROVIDER).',
    inputs: ['BulkSMSBD API key and approved sender ID', 'Resend API key and From address', 'DNS records from Resend (SPF, DKIM) and a DMARC record on your domain'],
    links: [{ href: '/integrations', label: 'API integrations' }, { href: '/notifications', label: 'Customer messages' }],
  },
  {
    id: 'domains', n: 10, title: 'Domains and HTTPS',
    why: 'The trader site and the four staff portals each need their own domain with a valid HTTPS certificate.',
    slots: [{ id: 'domains', need: ['trader', 'admin', 'finance', 'compliance', 'support'] }],
    documents: [],
    verification: 'none', checks: ['domains_https'], activation: 'developer', connectorBuilt: true,
    activationNote: 'The domains are pointed at the servers during deployment (developer). This page then checks DNS, HTTPS and certificate expiry.',
    inputs: ['Trader site domain', 'Admin, finance, compliance and support portal domains (separate from the trader site)', 'DNS access to point them at the servers'],
  },
  {
    id: 'hosting', n: 11, title: 'Servers, backups and monitoring',
    why: 'A tested backup is the only protection against losing the ledger. A backup that was never restored does not count.',
    slots: [{ id: 'hosting', need: ['cloud', 'region', 'backupMethod', 'backupFrequency', 'retentionDays', 'offsite', 'lastRestoreTest'] }],
    documents: [DOC('restore_test', 'Last restore test record'), DOC('runbook', 'Restore runbook', false)],
    verification: 'external', checks: ['system_health', 'restore_recent'], activation: 'developer', connectorBuilt: true,
    activationNote: 'Deployment is done by the developer. Database passwords never go in the staff panel.',
    inputs: ['Cloud company and region', 'Backup method, frequency and retention', 'Off-site copy (yes/no)', 'Date and record of the last restore test', 'Status or monitoring page'],
  },
  {
    id: 'vault', n: 12, title: 'Secret storage (vault)',
    why: 'Keys and personal data are encrypted with the server\'s key ring. Secrets are never shown in full after saving.',
    slots: [],
    documents: [],
    verification: 'none', checks: ['vault_keys'], activation: 'developer', connectorBuilt: true,
    activationNote: 'Built in. At deployment the developer moves the key ring into the hosting company\'s secret manager (never a file).',
    inputs: ['A secret manager at the hosting company for FIELD_KEYS, SESSION_SECRET and database credentials', 'A key rotation schedule'],
  },
  {
    id: 'pentest', n: 13, title: 'External penetration test',
    why: 'An outside firm must test the system before launch. Internal scans are not an external test.',
    slots: [{ id: 'pentest', need: ['firm', 'scope', 'domainsInScope'] }],
    documents: [DOC('pentest_report', 'Pen-test report'), DOC('retest_report', 'Retest report', false)],
    verification: 'external', checks: ['pentest_findings'], activation: 'none', connectorBuilt: true,
    activationNote: 'Ready only when the outside report is uploaded, every critical and high finding is fixed and retested, and an admin signs it off.',
    inputs: ['Testing firm and scope', 'Domains in scope (needs the real domains first)', 'Report and retest report', 'Findings with severity and fix status'],
  },
  {
    id: 'passkeys', n: 14, title: 'Staff security keys',
    why: 'In production staff sign in only with a hardware security key. Each person should have a spare key.',
    slots: [],
    documents: [],
    verification: 'none', checks: ['staff_keys'], activation: 'none', connectorBuilt: true,
    activationNote: 'Built in. Development sign-in links and passwords are refused in production.',
    inputs: ['Two hardware security keys per staff member (for example YubiKey 5)', 'Optional: the approved key models (AAGUIDs)'],
    links: [{ href: '/staff', label: 'Staff' }],
  },
  {
    id: 'legal', n: 15, title: 'Legal pages and compliance documents',
    why: 'Customers agree to the Client Agreement and Privacy Policy at sign-up. The texts must come from your lawyer.',
    slots: [],
    documents: [DOC('legal_opinion', 'Lawyer\'s sign-off letter', false)],
    verification: 'legal', checks: ['legal_published'], activation: 'admin', connectorBuilt: true,
    activationNote: 'Each document is written, approved by an admin and then published on the Legal documents page.',
    inputs: ['Terms, Privacy, Risk disclosure, Cookie policy, Deposit and withdrawal policy, Trading conditions, Client agreement, AML policy: final texts from your lawyer', 'Jurisdiction and effective dates'],
    links: [{ href: '/legal', label: 'Legal documents' }],
  },
  {
    id: 'terminal', n: 16, title: 'Trading terminal and execution',
    why: 'Real trades run inside Helogen today (B-book, internal execution at live prices). MetaTrader and the LP come later.',
    slots: [],
    documents: [],
    verification: 'external', checks: ['terminal_live'], activation: 'developer', connectorBuilt: true,
    activationNote: 'Real-account trading is a developer switch (HELOGEN_REAL_TRADING). Changing it is never offered here.',
    inputs: ['Owner sign-off on the live trading checklist below', 'Exposure limit per symbol (HELOGEN_HOUSE_MAX_LOTS)', 'LP and MT5 items above, when A-book or MetaTrader is wanted'],
    links: [{ href: '/exposure', label: 'Exposure' }, { href: '/switches', label: 'Emergency switches' }],
  },
];

export function readinessCategory(id: string): ReadinessCategory | undefined {
  return READINESS.find((c) => c.id === id);
}

/** The documents of every section (for the upload form check). */
export function readinessDocKind(categoryId: string, kind: string): ReadinessDocKind | undefined {
  return readinessCategory(categoryId)?.documents.find((d) => d.kind === kind);
}

/** What the admin app knows about one section. */
export interface ReadinessFacts {
  /** Needed values saved / needed in total. */
  have: number;
  needed: number;
  /** Required documents uploaded (and not withdrawn) / required in total; expired ones count separately. */
  docsHave: number;
  docsNeeded: number;
  docsExpired: number;
  /** Anything at all on file (values or any document). */
  anything: boolean;
  /** A linked service is switched off. */
  off: boolean;
  /** Latest automatic check since the values last changed (null = none run or none available). */
  check: { ok: boolean } | null;
  /** The two-admin sign-off is in force (given after the last change and not withdrawn). */
  verified: boolean;
  /** The sign-off was withdrawn (proof found wrong or out of date). */
  withdrawn: boolean;
  /** The feature is actually running in this system now. */
  live: boolean;
}

/**
 * The state of one section, and what stands in the way, in order. Pure: same facts, same answer.
 *  suspended → not configured → awaiting information → failed → configured (check not passed yet)
 *  → connection verified / awaiting external approval / awaiting legal verification (sign-off missing)
 *  → configured (connection not built yet) → active (running) → ready for activation.
 */
export function readinessState(c: ReadinessCategory, f: ReadinessFacts): { state: ReadinessState; blockers: string[] } {
  const blockers: string[] = [];
  const needsSignOff = c.verification !== 'none';
  if (f.off) blockers.push('A linked service is switched off.');
  if (f.docsExpired > 0) blockers.push('A document has expired. Upload the renewed one.');
  if (f.withdrawn) blockers.push('An admin withdrew the sign-off. Check the proof again.');
  if (blockers.length) return { state: 'suspended', blockers };
  if (!f.anything && !f.live && f.check === null) {
    return { state: 'not_configured', blockers: [f.needed > 0 ? 'Nothing saved yet.' : 'Nothing set up yet.'] };
  }
  // Missing details come first: a check usually fails because of them.
  if (f.have < f.needed) blockers.push(`${f.needed - f.have} of ${f.needed} needed details are missing.`);
  if (f.docsHave < f.docsNeeded) blockers.push(`${f.docsNeeded - f.docsHave} required document(s) missing.`);
  if (blockers.length) return { state: 'awaiting_information', blockers };
  if (f.check && !f.check.ok) return { state: 'failed', blockers: ['The last automatic check failed. Open the check result.'] };
  if (c.checks.length && !f.check) return { state: 'configured', blockers: ['Run the automatic check.'] };
  if (needsSignOff && !f.verified) {
    if (c.checks.length && f.check?.ok) return { state: 'connection_verified', blockers: ['An admin must confirm the outside proof.'] };
    return c.verification === 'legal'
      ? { state: 'awaiting_legal_verification', blockers: ['A lawyer must approve the texts, then an admin signs off.'] }
      : { state: 'awaiting_external_approval', blockers: ['An admin must confirm the outside proof.'] };
  }
  if (!c.connectorBuilt) return { state: 'configured', blockers: ['The connection is built once the provider gives its API documentation and sandbox.'] };
  if (f.live) return { state: 'active', blockers: [] };
  return { state: 'ready_for_activation', blockers: [c.activation === 'developer' ? 'Waiting for the developer to switch it on.' : c.activation === 'admin' ? 'An admin switches it on (see the linked page).' : 'Nothing else to do.'] };
}

/** Days until a YYYY-MM-DD date (negative = past). null for a missing or bad date. */
export function daysUntil(date: string | null | undefined, now: number): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return Math.floor((t - now) / 86_400_000);
}
/** Expiry warnings start this many days ahead. */
export const EXPIRY_WARN_DAYS = 60;

/**
 * The live-trading checklist (owner's brief: terminal production conversion). `auto` items are checked by the
 * system; the rest need a person's sign-off with evidence. Real-money activation stays developer-controlled.
 */
export const LIVE_TRADING_CHECKLIST: readonly { id: string; label: string; auto: boolean }[] = [
  { id: 'feed_live', label: 'Live prices for every enabled symbol, with stale-price stop', auto: true },
  { id: 'feed_paid', label: 'Paid feed for forex, metals, energy and indices', auto: true },
  { id: 'specs', label: 'Contract specs (size, margin, stops level) set for every enabled symbol', auto: true },
  { id: 'sessions', label: 'Trading hours and holidays set', auto: true },
  { id: 'house_limit', label: 'Exposure limit per symbol set (HELOGEN_HOUSE_MAX_LOTS)', auto: true },
  { id: 'kill_switches', label: 'Emergency switches work (an admin approves)', auto: true },
  { id: 'nid_gate', label: 'Real trading only after the NID is approved', auto: true },
  { id: 'idempotency', label: 'Every order has an idempotency key; duplicate orders are refused', auto: true },
  { id: 'margin', label: 'Margin check and stop-out tested', auto: false },
  { id: 'reconciliation', label: 'Ledger and trading balances reconcile daily', auto: false },
  { id: 'licence', label: 'Broker licence verified (section 1)', auto: true },
  { id: 'client_money', label: 'Client money account verified (section 2)', auto: true },
  { id: 'legal', label: 'Risk disclosure, client agreement and trading conditions published (section 15)', auto: true },
  { id: 'pentest', label: 'External pen test passed (section 13)', auto: true },
  { id: 'backups', label: 'Backups restored successfully (section 11)', auto: true },
  { id: 'lp', label: 'LP connected, if A-book is used (section 6)', auto: true },
  { id: 'mt5', label: 'MT5 bridge connected, if MetaTrader is offered (section 5)', auto: true },
  { id: 'owner', label: 'Owner\'s written go-ahead for real money', auto: false },
];
