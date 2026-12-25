/**
 * Outside services ("API integrations") the platform uses, and where each one's keys come from at run time.
 *
 * Admins paste a key on the Admin portal's API integrations page; as soon as an admin saves it, the key is stored
 * encrypted in the database (integration_settings) and every server process picks it up within a few seconds, with no
 * code change or restart. A field with no saved value falls back to the environment (the vault), then to a free default.
 *
 * Rules (CLAUDE.md #4, #5, #6):
 * - Every saved value is sealed with the field-encryption key ring. A key is never sent back to a browser in full:
 *   pages see only a mask (last 4 characters of a long key).
 * - Error messages never contain a value.
 * - URLs must be https to a public host name (no IP addresses, localhost or internal names).
 */

export type IntegrationCost = 'free' | 'paid';
export interface IntegrationField {
  key: string;
  label: string;
  /** Secret: encrypted, shown masked, never prefilled in a form. */
  secret: boolean;
  /** Environment variable used when nothing is saved. */
  env?: string;
  /** Free default used when nothing is saved and the environment has none. */
  default?: string;
  required: boolean;
  /** Returns what to fix, or null when the value is fine. */
  check: (v: string) => string | null;
  hint?: string;
  /** Longest value accepted (default 300). Only long keys (e.g. a payment company's signing key) raise it. */
  max?: number;
}
export interface IntegrationSlot {
  id: string;
  name: string;
  group: string;
  /** What it powers, in plain words. */
  powers: string;
  cost: IntegrationCost;
  /**
   * built: pasting the key turns the feature on. keyless: built in, free, nothing to paste.
   * vendor: the code for this service is written once the company is chosen; keys can be saved ahead.
   * page: managed on its own page (link).
   * record: facts the company must keep on file (licence, bank, domains, ...). Nothing connects with them; the
   * Production readiness page checks them and an admin confirms the outside proof (never "verified" on entry).
   */
  kind: 'built' | 'keyless' | 'vendor' | 'page' | 'record';
  fields: IntegrationField[];
  /** Environment values are used only when this variable has this value (e.g. SMS_PROVIDER=bulksmsbd). */
  envGate?: { name: string; value: string };
  testable: boolean;
  link?: { href: string; label: string };
  /** Example companies, so the owner knows what to buy. */
  examples?: string;
}

const MAX = 300;
const len = (min: number, max = MAX) => (v: string) => (v.length < min || v.length > max ? `Use ${min} to ${max} characters.` : null);
const pattern = (re: RegExp, msg: string) => (v: string) => (re.test(v) ? null : msg);
const noSpace = (min: number, max = 200) => pattern(new RegExp(`^[\\x21-\\x7e]{${min},${max}}$`), `Paste the value exactly (${min} to ${max} characters, no spaces).`);

/** https to a public host name only. */
export function checkPublicUrl(v: string): string | null {
  let u: URL;
  try { u = new URL(v); } catch { return 'Enter a full address that starts with https://'; }
  if (u.protocol !== 'https:') return 'The address must start with https://';
  if (u.username || u.password) return 'Leave the user name and password out of the address.';
  const h = u.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) || /^\d+(\.\d+)*$/.test(h)) return 'Use a public host name (no IP address).';
  if (h === 'localhost' || /\.(local|localhost|internal|lan|home|corp|test|invalid)$/.test(h)) return 'Use a public host name.';
  if (v.length > 200) return 'The address is too long.';
  return null;
}

const SAFE_TEXT = /^[^\u0000-\u001f\u007f<>]*$/;
const text = (min: number, max = 120) => (v: string) => (v.length < min || v.length > max ? `Use ${min} to ${max} characters.` : SAFE_TEXT.test(v) ? null : 'Remove angle brackets (< >) and hidden characters.');
const oneOf = (list: readonly string[]) => (v: string) => (list.includes(v) ? null : `Write one of: ${list.join(', ')}.`);
/** A calendar date written YYYY-MM-DD (years 1990 to 2100). */
export function checkDate(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'Write the date as YYYY-MM-DD.';
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) return 'This date does not exist.';
  const y = d.getUTCFullYear();
  return y < 1990 || y > 2100 ? 'Use a year between 1990 and 2100.' : null;
}
/** A public host name (no scheme, path, IP address or internal name). */
export function checkHostName(v: string): string | null {
  const h = v.toLowerCase();
  if (h.length > 253 || !/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)) return 'Write only the host name, like trade.example.com';
  if (/\.(local|localhost|internal|lan|home|corp|test|invalid|example)$/.test(h)) return 'Use a public host name.';
  return null;
}
/** host:port of a public server (MetaTrader, FIX). */
export function checkHostPort(v: string): string | null {
  const m = /^([^:]+):(\d{1,5})$/.exec(v);
  if (!m) return 'Write it as host:port, like mt5.example.com:443';
  const port = Number(m[2]);
  if (port < 1 || port > 65535) return 'The port must be 1 to 65535.';
  return checkHostName(m[1]!);
}
const DATE = { check: checkDate, hint: 'YYYY-MM-DD' };
const COUNTRY = { check: pattern(/^[A-Z]{2}$/, 'Use the 2-letter country code, like BD or GB.'), hint: '2-letter code, like BD' };
const CURRENCY = { check: pattern(/^[A-Z]{3}$/, 'Use the 3-letter currency code, like USD or BDT.'), hint: 'USD, BDT, ...' };
const MODE = (key = 'mode'): IntegrationField => ({ key, label: 'Sandbox or production', secret: false, required: true, check: oneOf(['sandbox', 'production']), hint: 'sandbox or production' });
const fact = (key: string, label: string, required: boolean, check: (v: string) => string | null = text(2), hint?: string): IntegrationField => ({ key, label, secret: false, required, check, hint });
const hidden = (key: string, label: string, required: boolean, check: (v: string) => string | null = noSpace(4, 120), hint?: string): IntegrationField => ({ key, label, secret: true, required, check, hint });

const apiUrl = (label = 'API address'): IntegrationField => ({ key: 'apiUrl', label, secret: false, required: true, check: checkPublicUrl, hint: 'Starts with https://' });
const apiKey = (env?: string, check = noSpace(8)): IntegrationField => ({ key: 'apiKey', label: 'API key', secret: true, required: true, env, check });
const apiSecret = (label = 'API secret'): IntegrationField => ({ key: 'apiSecret', label, secret: true, required: true, check: noSpace(8) });

/** Every outside service the platform uses or needs. Order = order on the page. */
export const INTEGRATIONS: readonly IntegrationSlot[] = [
  {
    id: 'sms', name: 'SMS (BulkSMSBD)', group: 'Messages', cost: 'paid', kind: 'built', testable: false,
    powers: 'Phone codes when customers verify their phone, and deposit and withdrawal SMS.',
    envGate: { name: 'SMS_PROVIDER', value: 'bulksmsbd' },
    fields: [
      apiKey('SMS_API_KEY'),
      { key: 'senderId', label: 'Sender ID', secret: false, env: 'SMS_SENDER_ID', required: true, check: pattern(/^[A-Za-z0-9]{3,15}$/, 'Use 3 to 15 letters or numbers.'), hint: 'The name BulkSMSBD approved for you' },
    ],
    examples: 'bulksmsbd.net',
  },
  {
    id: 'email', name: 'Email (Resend)', group: 'Messages', cost: 'paid', kind: 'built', testable: true,
    powers: 'Sign-in links, security alerts, support replies and money emails.',
    envGate: { name: 'MAIL_PROVIDER', value: 'resend' },
    fields: [
      apiKey('MAIL_API_KEY', pattern(/^re_[A-Za-z0-9_]{10,120}$/, 'Resend keys start with re_')),
      { key: 'from', label: 'From address', secret: false, env: 'MAIL_FROM', required: true, check: pattern(/^[^<>\r\n]{0,60}<?[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}>?$/i, 'Use an address like Helogen <no-reply@example.com>'), hint: 'Helogen <no-reply@your-domain.com>' },
    ],
    examples: 'resend.com',
  },
  {
    id: 'binance', name: 'Binance prices', group: 'Live prices', cost: 'free', kind: 'built', testable: true,
    powers: 'Live prices for crypto and EURUSD. Free, no key needed.',
    fields: [{ key: 'apiUrl', label: 'API address', secret: false, env: 'BINANCE_API_URL', default: 'https://data-api.binance.vision', required: true, check: (v) => checkPublicUrl(v) ?? (/^https:\/\/(data-api\.binance\.vision|api[1-4]?\.binance\.com)\/?$/.test(v) ? null : 'Use https://data-api.binance.vision or https://api.binance.com'), hint: 'Only Binance hosts are accepted' }],
  },
  {
    id: 'binance_futures', name: 'Binance Futures prices', group: 'Live prices', cost: 'free', kind: 'keyless', testable: true,
    powers: 'Live prices for gold, silver and oil. Free, no key needed.', fields: [],
  },
  {
    id: 'hyperliquid', name: 'Hyperliquid prices', group: 'Live prices', cost: 'free', kind: 'keyless', testable: true,
    powers: 'Live prices for GBPUSD and USDJPY. Free, no key needed.', fields: [],
  },
  {
    id: 'tradermade', name: 'TraderMade prices', group: 'Live prices', cost: 'paid', kind: 'built', testable: true,
    powers: 'Forex, metals, oil and index prices for symbols set to TraderMade in Markets.',
    fields: [apiKey('TRADERMADE_API_KEY', pattern(/^[A-Za-z0-9_-]{8,128}$/, 'Paste the TraderMade API key (8 to 128 letters, numbers, - or _).'))],
    examples: 'tradermade.com',
  },
  {
    id: 'twelvedata', name: 'Twelve Data prices', group: 'Live prices', cost: 'paid', kind: 'built', testable: true,
    powers: 'Live streaming prices for every market (forex, metals, energy, indices, stocks, crypto) set to Twelve Data in Markets. Needs a business plan with WebSocket (Venture or above) to show prices to customers.',
    fields: [apiKey('TWELVEDATA_API_KEY', pattern(/^[A-Za-z0-9]{16,64}$/, 'Paste the Twelve Data API key (16 to 64 letters and numbers).'))],
    examples: 'twelvedata.com',
  },
  {
    id: 'siftingio', name: 'SiftingIO market data', group: 'Live prices', cost: 'paid', kind: 'built', testable: true,
    powers: 'Home page charts: forex, metals, energy and US stock prices (history and live). Free plan: 5 live symbols, 10,000 calls a month.',
    fields: [apiKey('SIFTINGIO_API_KEY', pattern(/^sft_[A-Za-z0-9_-]{16,128}$/, 'Paste the SiftingIO API key (it starts with sft_).'))],
    examples: 'sifting.io',
  },
  {
    id: 'google', name: 'Google sign-in', group: 'Sign-in', cost: 'free', kind: 'built', testable: false,
    powers: 'The "Continue with Google" button for customers.',
    fields: [
      { key: 'clientId', label: 'Client ID', secret: false, env: 'GOOGLE_CLIENT_ID', required: true, check: pattern(/^[0-9]{5,20}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/, 'It ends with .apps.googleusercontent.com') },
      { key: 'clientSecret', label: 'Client secret', secret: true, env: 'GOOGLE_CLIENT_SECRET', required: true, check: noSpace(20, 100) },
    ],
    examples: 'console.cloud.google.com',
  },
  {
    id: 'firebase', name: 'Google sign-in (Firebase)', group: 'Sign-in', cost: 'free', kind: 'built', testable: false,
    powers: 'Google sign-in through Firebase. Used only when Google sign-in above is empty.',
    fields: [
      { key: 'apiKey', label: 'Web API key', secret: false, env: 'FIREBASE_API_KEY', required: true, check: pattern(/^AIza[0-9A-Za-z_-]{35}$/, 'It starts with AIza and has 39 characters.') },
      { key: 'authDomain', label: 'Auth domain', secret: false, env: 'FIREBASE_AUTH_DOMAIN', required: true, check: pattern(/^[a-z0-9.-]{4,100}$/, 'A host name like my-app.firebaseapp.com') },
      { key: 'projectId', label: 'Project ID', secret: false, env: 'FIREBASE_PROJECT_ID', required: true, check: pattern(/^[a-z0-9-]{4,40}$/, 'Lower-case letters, numbers and dashes.') },
      { key: 'appId', label: 'App ID', secret: false, env: 'FIREBASE_APP_ID', required: true, check: pattern(/^1:\d{5,20}:web:[0-9a-f]{6,40}$/, 'It looks like 1:1234567890:web:abc123') },
    ],
  },
  {
    id: 'insight', name: 'News and calendar', group: 'Market content', cost: 'paid', kind: 'built', testable: true,
    powers: 'Economic calendar, analyst views and market news for customers.',
    fields: [
      { ...apiUrl('Feed address'), env: 'INSIGHT_PROVIDER_URL' },
      { key: 'apiKey', label: 'API key', secret: true, env: 'INSIGHT_PROVIDER_KEY', required: false, check: noSpace(8) },
    ],
  },
  {
    id: 'sanctions', name: 'UN sanctions list', group: 'Compliance', cost: 'free', kind: 'keyless', testable: false,
    powers: 'Checks every new customer against the UN Security Council list. Free, refreshed daily.', fields: [],
  },
  {
    id: 'metamask_wallet', name: 'MetaMask company wallet', group: 'Payments', cost: 'free', kind: 'page', testable: false,
    powers: 'The public wallet address that receives MetaMask deposits.', fields: [],
    link: { href: '/wallet', label: 'Open Deposit wallet' },
  },
  // Not built yet: the code is written for the company the owner signs with. Keys can be saved ahead (encrypted).
  {
    id: 'nid_check', name: 'NID verification', group: 'Compliance', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Checks a customer\'s NID with the national database. Today a compliance officer checks it by hand.',
    fields: [apiUrl(), apiKey(), { ...apiSecret(), required: false }], examples: 'Porichoy, or another NID verification company',
  },
  {
    id: 'pep_screening', name: 'PEP screening', group: 'Compliance', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Checks customers against politically exposed persons lists.',
    fields: [apiUrl(), apiKey()], examples: 'ComplyAdvantage, Dow Jones, Refinitiv World-Check',
  },
  {
    id: 'card_payments', name: 'Card payments', group: 'Payments', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Card deposits on the payment company\'s own page (we never see card numbers).',
    fields: [{ key: 'merchantId', label: 'Store or merchant ID', secret: false, required: true, check: len(3, 100) }, apiSecret('Secret key'), { key: 'webhookSecret', label: 'Webhook signing secret', secret: true, required: false, check: noSpace(8) }, { ...MODE(), required: false }],
    examples: 'SSLCommerz, Stripe, Checkout.com',
  },
  {
    id: 'bkash', name: 'bKash payments', group: 'Payments', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'bKash deposits (tokenized checkout) and, later, bKash payouts. Today bKash deposits are checked by hand.',
    fields: [
      { ...apiUrl('bKash API address'), required: false },
      fact('username', 'Merchant user name', true, noSpace(3, 80)),
      hidden('password', 'Merchant password', true, noSpace(4, 120)),
      { key: 'appKey', label: 'App key', secret: true, required: true, check: noSpace(8) },
      { key: 'appSecret', label: 'App secret', secret: true, required: true, check: noSpace(8) },
      MODE(),
    ],
    examples: 'bKash merchant account (developer.bka.sh)',
  },
  {
    id: 'nagad', name: 'Nagad payments', group: 'Payments', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Nagad deposits through the Nagad payment gateway. Today Nagad deposits are checked by hand.',
    fields: [
      { ...apiUrl('Nagad API address'), required: false },
      fact('merchantId', 'Merchant ID', true, pattern(/^[0-9]{6,20}$/, 'Use the numbers of the merchant ID.')),
      fact('merchantNumber', 'Merchant wallet number', true, pattern(/^01[3-9][0-9]{8}$/, 'An 11-digit number starting 01.')),
      { key: 'pgPublicKey', label: 'Nagad public key', secret: false, required: true, max: 1200, check: pattern(/^[A-Za-z0-9+/=]{200,1200}$/, 'Paste the key text without the BEGIN and END lines.'), hint: 'From Nagad, without the BEGIN/END lines' },
      { key: 'merchantPrivateKey', label: 'Merchant private key', secret: true, required: true, max: 3000, check: pattern(/^[A-Za-z0-9+/=]{600,3000}$/, 'Paste the key text without the BEGIN and END lines.'), hint: 'The signing key Nagad registered. Never a wallet key.' },
      MODE(),
    ],
    examples: 'Nagad merchant account',
  },
  {
    id: 'bank_gateway', name: 'Bank payment gateway', group: 'Payments', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Bank transfers or internet banking through the bank\'s own API. Today bank deposits are checked by hand.',
    fields: [
      fact('bankName', 'Bank name', true),
      fact('merchantId', 'Merchant ID', true, len(3, 100)),
      { ...apiUrl(), required: false },
      { key: 'apiKey', label: 'API key', secret: true, required: true, check: noSpace(8) },
      { ...apiSecret(), required: false },
      { key: 'webhookSecret', label: 'Webhook signing secret', secret: true, required: false, check: noSpace(8) },
      MODE(),
    ],
    examples: 'Your bank\'s merchant or corporate API',
  },
  {
    id: 'payouts', name: 'Payout provider', group: 'Payments', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Sends approved withdrawals automatically. Today finance pays them by hand in batches.',
    fields: [apiUrl(), apiKey(), apiSecret(), { ...MODE(), required: false }], examples: 'bKash, Nagad or bank payout API',
  },
  {
    id: 'mt_bridge', name: 'MT4 / MT5 bridge', group: 'Trading', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Copies trades and balances to MetaTrader servers.',
    fields: [
      apiUrl('Bridge address'), { key: 'login', label: 'Manager login', secret: false, required: true, check: len(2, 60) }, apiKey(),
      fact('serverName', 'MT5 server name', false, text(2, 80)),
      fact('serverAddress', 'MT5 server address', false, checkHostPort, 'host:port'),
      fact('serverId', 'Server ID', false, text(1, 40)),
      fact('whiteLabel', 'White label or licence company', false, text(2, 120)),
      fact('licenceRef', 'MetaQuotes licence reference', false, text(2, 120)),
      hidden('managerPassword', 'Manager password', false, noSpace(6, 120)),
      fact('environment', 'Demo or live server', false, oneOf(['demo', 'live']), 'demo or live'),
    ],
    examples: 'MetaQuotes licence and a bridge company',
  },
  {
    id: 'liquidity', name: 'Liquidity provider', group: 'Trading', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Sends customer trades to a liquidity provider (A-book).',
    fields: [
      apiUrl(), apiKey(), { ...apiSecret(), required: false },
      fact('lpName', 'LP company name', false, text(2, 120)),
      fact('agreementRef', 'Agreement reference', false, text(2, 120)),
      fact('fixHost', 'FIX server', false, checkHostPort, 'host:port'),
      fact('senderCompId', 'FIX SenderCompID', false, pattern(/^[A-Za-z0-9_.-]{2,40}$/, 'Letters, numbers, dot, dash or underscore.')),
      fact('targetCompId', 'FIX TargetCompID', false, pattern(/^[A-Za-z0-9_.-]{2,40}$/, 'Letters, numbers, dot, dash or underscore.')),
      hidden('fixPassword', 'FIX password', false, noSpace(4, 120)),
      fact('instruments', 'Instruments covered', false, text(2, 300), 'e.g. FX majors, XAUUSD, indices'),
      fact('sessions', 'Trading sessions', false, text(2, 200), 'e.g. Sun 22:00 to Fri 22:00 UTC'),
      fact('environment', 'UAT or production', false, oneOf(['uat', 'production']), 'uat or production'),
    ],
    examples: 'Your LP or prime broker',
  },
  {
    id: 'liveness', name: 'Selfie liveness check', group: 'Compliance', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Checks that a real person takes the verification selfie. Today a compliance officer compares it by hand.',
    fields: [apiUrl(), apiKey(), { ...apiSecret(), required: false }], examples: 'Sumsub, Onfido, Veriff',
  },
  {
    id: 'adverse_media', name: 'Adverse media screening', group: 'Compliance', cost: 'paid', kind: 'vendor', testable: false,
    powers: 'Searches news for financial crime linked to a customer. Results always go to a compliance officer.',
    fields: [apiUrl(), apiKey()], examples: 'ComplyAdvantage, Dow Jones, LexisNexis',
  },
  // Facts the company keeps on file (Production readiness page). Encrypted like keys; an admin's save applies each change.
  {
    id: 'broker_licence', name: 'Broker licence', group: 'Company records', cost: 'free', kind: 'record', testable: false,
    powers: 'The licence that allows Helogen to offer trading. Shown to staff only; an admin confirms the proof.',
    fields: [
      fact('licenceNumber', 'Licence number', true, text(2, 80)),
      fact('legalEntity', 'Licensed company (legal name)', true, text(2, 160)),
      fact('regulator', 'Regulator', true, text(2, 160)),
      { key: 'country', label: 'Country', secret: false, required: true, ...COUNTRY },
      fact('jurisdiction', 'Jurisdiction', true, text(2, 120)),
      fact('licenceClass', 'Licence type or class', false, text(2, 120)),
      { key: 'issuedOn', label: 'Issued on', secret: false, required: false, ...DATE },
      { key: 'expiresOn', label: 'Valid until', secret: false, required: true, ...DATE },
      { ...apiUrl('Regulator register page'), key: 'registerUrl', required: false, hint: 'The public register entry, https://' },
      fact('verificationRef', 'Verification reference', false, text(2, 120)),
    ],
  },
  {
    id: 'company_registration', name: 'Company registration', group: 'Company records', cost: 'free', kind: 'record', testable: false,
    powers: 'The registered company behind Helogen.',
    fields: [
      fact('registeredName', 'Registered name', true, text(2, 160)),
      fact('registrationNumber', 'Registration number', true, text(2, 80)),
      { key: 'country', label: 'Country', secret: false, required: true, ...COUNTRY },
      fact('registeredAddress', 'Registered address', true, text(5, 300)),
      { key: 'incorporatedOn', label: 'Incorporated on', secret: false, required: false, ...DATE },
      hidden('taxId', 'Tax ID', false, text(3, 60)),
      { ...apiUrl('Company register page'), key: 'registryUrl', required: false, hint: 'The public registry entry, https://' },
    ],
  },
  {
    id: 'bank_client_funds', name: 'Client money bank account', group: 'Company records', cost: 'free', kind: 'record', testable: false,
    powers: 'The segregated account that holds customers\' money. Never mixed with the company\'s own money.',
    fields: [
      fact('bankName', 'Bank name', true, text(2, 120)),
      fact('accountName', 'Account name', true, text(2, 160)),
      hidden('accountNumber', 'Account number', true, pattern(/^[A-Za-z0-9 -]{5,40}$/, 'Letters, numbers, spaces or dashes (5 to 40).')),
      hidden('swift', 'SWIFT / BIC', false, pattern(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'A SWIFT code has 8 or 11 letters and numbers.')),
      hidden('routing', 'Routing number', false, pattern(/^[0-9]{4,15}$/, 'Numbers only.')),
      fact('branch', 'Branch', false, text(2, 120)),
      { key: 'currency', label: 'Currency', secret: false, required: true, ...CURRENCY },
      fact('segregationRef', 'Segregation letter reference', false, text(2, 120)),
    ],
  },
  {
    id: 'bank_operating', name: 'Company operating bank account', group: 'Company records', cost: 'free', kind: 'record', testable: false,
    powers: 'The company\'s own account (fees, salaries). Kept apart from client money.',
    fields: [
      fact('bankName', 'Bank name', true, text(2, 120)),
      fact('accountName', 'Account name', true, text(2, 160)),
      hidden('accountNumber', 'Account number', true, pattern(/^[A-Za-z0-9 -]{5,40}$/, 'Letters, numbers, spaces or dashes (5 to 40).')),
      hidden('swift', 'SWIFT / BIC', false, pattern(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'A SWIFT code has 8 or 11 letters and numbers.')),
      fact('branch', 'Branch', false, text(2, 120)),
      { key: 'currency', label: 'Currency', secret: false, required: true, ...CURRENCY },
    ],
  },
  {
    id: 'price_feed_contract', name: 'Paid price feed contract', group: 'Company records', cost: 'free', kind: 'record', testable: false,
    powers: 'What the paid price feed covers. The key itself is saved on the provider (for example TraderMade above).',
    fields: [
      fact('provider', 'Provider', true, text(2, 80)),
      fact('plan', 'Plan', true, text(2, 80)),
      fact('assetClasses', 'Asset classes', true, text(2, 200), 'e.g. forex, metals, energy, indices'),
      fact('symbols', 'Symbols covered', false, text(2, 300)),
      fact('frequency', 'Update frequency', false, text(2, 60), 'e.g. streaming, 1 second'),
      fact('contractRef', 'Contract reference', false, text(2, 120)),
      { key: 'renewsOn', label: 'Renews on', secret: false, required: false, ...DATE },
    ],
  },
  {
    id: 'domains', name: 'Domains', group: 'Company records', cost: 'free', kind: 'record', testable: false,
    powers: 'The web addresses of the trader site and the four staff portals. Checked for DNS and HTTPS.',
    fields: [
      fact('trader', 'Trader site', true, checkHostName, 'e.g. trade.example.com'),
      fact('admin', 'Admin portal', true, checkHostName),
      fact('finance', 'Finance portal', true, checkHostName),
      fact('compliance', 'Compliance portal', true, checkHostName),
      fact('support', 'Support portal', true, checkHostName),
    ],
  },
  {
    id: 'hosting', name: 'Servers and backups', group: 'Company records', cost: 'free', kind: 'record', testable: false,
    powers: 'Where the system runs and how the database is backed up. Never put a server or database password here.',
    fields: [
      fact('cloud', 'Cloud or hosting company', true, text(2, 80)),
      fact('region', 'Region', true, text(2, 80)),
      fact('backupMethod', 'Backup method', true, text(2, 200), 'e.g. managed PostgreSQL snapshots + WAL archive'),
      fact('backupFrequency', 'Backup frequency', true, text(2, 80), 'e.g. every 15 minutes'),
      fact('retentionDays', 'Backups kept (days)', true, pattern(/^[1-9][0-9]{0,3}$/, 'A number of days.')),
      fact('offsite', 'Copy in another region', true, oneOf(['yes', 'no']), 'yes or no'),
      { key: 'lastRestoreTest', label: 'Last restore test', secret: false, required: true, ...DATE },
      { ...apiUrl('Status or monitoring page'), key: 'monitoringUrl', required: false },
      fact('runbookRef', 'Restore runbook reference', false, text(2, 120)),
    ],
  },
  {
    id: 'pentest', name: 'External penetration test', group: 'Company records', cost: 'free', kind: 'record', testable: false,
    powers: 'The outside security firm that tests the system before launch. Internal scans never count as this test.',
    fields: [
      fact('firm', 'Testing firm', true, text(2, 120)),
      fact('scope', 'Scope', true, text(5, 300), 'e.g. trader site, staff portals, APIs'),
      fact('domainsInScope', 'Domains in scope', true, text(4, 300)),
      { key: 'startedOn', label: 'Test started', secret: false, required: false, ...DATE },
      { key: 'reportOn', label: 'Report date', secret: false, required: false, ...DATE },
      fact('reportRef', 'Report reference', false, text(2, 120)),
      { key: 'retestOn', label: 'Retest date', secret: false, required: false, ...DATE },
    ],
  },
];

export function integrationSlot(id: string): IntegrationSlot | undefined {
  return INTEGRATIONS.find((s) => s.id === id);
}

/** Long values show their last 4 characters; short ones show nothing. */
export function maskValue(v: string): string {
  return v.length >= 12 ? `••••${v.slice(-4)}` : '••••';
}

export interface SealLike { encrypt(plain: string, aad: string): string; decrypt(sealed: string, aad: string): string }
export type IntegrationQuery = (sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;
export const sealAad = (slot: string, field: string) => `integration:${slot}:${field}`;

export type ValueSource = 'saved' | 'env' | 'default' | 'none';
export type IntegrationState = 'connected' | 'empty' | 'off' | 'free' | 'saved' | 'page';
export interface ActiveIntegration {
  /** True only when the code is built, the slot is not switched off and every required value is there. */
  on: boolean;
  off: boolean;
  values: Record<string, string>;
  sources: Record<string, ValueSource>;
}
interface Row { sealed: Record<string, string>; enabled: boolean; updatedAt: Date | null; requestId: string | null }

/**
 * Reads the active settings for every slot. One per server process. Rows are cached for `ttlMs` (default 5 s), so a
 * newly approved key is in use within seconds. When the database cannot be read, the last good copy (or the
 * environment) is used.
 */
export class IntegrationStore {
  private rows = new Map<string, Row>();
  private loadedAt = -Infinity;
  private loading: Promise<void> | null = null;
  constructor(private readonly cfg: { query: IntegrationQuery | null; cipher: SealLike; env?: Record<string, string | undefined>; ttlMs?: number; now?: () => number; onError?: (msg: string) => void }) {}
  private get now() { return this.cfg.now?.() ?? Date.now(); }
  private get env() { return this.cfg.env ?? process.env; }

  /** Loads the saved rows again now. */
  async refresh(): Promise<void> {
    if (!this.cfg.query) { this.loadedAt = this.now; return; }
    this.loading ??= (async () => {
      try {
        const list = await this.cfg.query!(`SELECT slot, sealed, enabled, updated_at, request_id FROM integration_settings`, []);
        const next = new Map<string, Row>();
        for (const r of list) {
          const sealed = r.sealed && typeof r.sealed === 'object' && !Array.isArray(r.sealed) ? (r.sealed as Record<string, string>) : {};
          next.set(String(r.slot), { sealed, enabled: r.enabled !== false, updatedAt: r.updated_at instanceof Date ? r.updated_at : null, requestId: r.request_id ? String(r.request_id) : null });
        }
        this.rows = next;
        this.loadedAt = this.now;
      } catch (e) {
        // Keep the last good copy; try again on the next read. Never pass the inner error text on (it may name a value).
        this.loadedAt = this.now - (this.cfg.ttlMs ?? 5_000) + 1_000;
        this.cfg.onError?.(`integration settings could not be read (${(e as Error).name})`);
      } finally { this.loading = null; }
    })();
    return this.loading;
  }
  private stale() { return this.now - this.loadedAt >= (this.cfg.ttlMs ?? 5_000); }

  /** The active settings, read fresh when the cache is old. */
  async get(slotId: string): Promise<ActiveIntegration> {
    if (this.stale()) await this.refresh();
    return this.resolve(slotId);
  }
  /** The same from the cache, without waiting (starts a refresh in the background when old). */
  peek(slotId: string): ActiveIntegration {
    if (this.stale()) void this.refresh();
    return this.resolve(slotId);
  }
  row(slotId: string): Row | undefined { return this.rows.get(slotId); }

  private resolve(slotId: string): ActiveIntegration {
    const slot = integrationSlot(slotId);
    const empty: ActiveIntegration = { on: false, off: false, values: {}, sources: {} };
    if (!slot) return empty;
    const row = this.rows.get(slotId);
    const env = this.env;
    const gateOk = !slot.envGate || env[slot.envGate.name] === slot.envGate.value;
    const values: Record<string, string> = {};
    const sources: Record<string, ValueSource> = {};
    for (const f of slot.fields) {
      const sealed = row?.sealed[f.key];
      let v: string | undefined;
      if (typeof sealed === 'string' && sealed) {
        try { v = this.cfg.cipher.decrypt(sealed, sealAad(slotId, f.key)); sources[f.key] = 'saved'; } catch { this.cfg.onError?.(`a saved value for ${slotId} could not be opened`); }
      }
      if (v === undefined && f.env && gateOk && env[f.env]) { v = env[f.env]!; sources[f.key] = 'env'; }
      if (v === undefined && f.default) { v = f.default; sources[f.key] = 'default'; }
      if (v === undefined) { sources[f.key] = 'none'; continue; }
      // A value that fails its own check (a bad environment line) counts as missing.
      if (f.check(v)) { sources[f.key] = 'none'; continue; }
      values[f.key] = v;
    }
    const off = row ? !row.enabled : false;
    const complete = slot.fields.every((f) => !f.required || values[f.key] !== undefined);
    const on = !off && complete && (slot.kind === 'built' || slot.kind === 'keyless');
    return { on, off, values, sources };
  }

  /** What the admin page shows: state, and each field masked (secrets) or plain. Never a full secret. */
  view(slotId: string): { state: IntegrationState; fields: { key: string; label: string; secret: boolean; required: boolean; hint?: string; shown: string; source: ValueSource }[]; updatedAt: Date | null } | null {
    const slot = integrationSlot(slotId);
    if (!slot) return null;
    const a = this.resolve(slotId);
    const anySaved = Object.values(a.sources).some((s) => s === 'saved');
    const state: IntegrationState = slot.kind === 'page' ? 'page'
      : a.off ? 'off'
      : slot.kind === 'keyless' ? 'free'
      : slot.kind === 'vendor' || slot.kind === 'record' ? (anySaved ? 'saved' : 'empty')
      : a.on ? 'connected' : 'empty';
    return {
      state,
      updatedAt: this.rows.get(slotId)?.updatedAt ?? null,
      fields: slot.fields.map((f) => {
        const v = a.values[f.key];
        return { key: f.key, label: f.label, secret: f.secret, required: f.required, hint: f.hint, source: a.sources[f.key] ?? 'none', shown: v === undefined ? '' : f.secret ? maskValue(v) : v };
      }),
    };
  }
}

/**
 * Checks what an admin typed for a slot. A blank secret keeps the value saved now (so a key never has to be pasted
 * again to change another field). Returns the values to seal, the fields kept, and a masked summary for the approver.
 */
export function cleanIntegrationInput(slotId: string, raw: Record<string, unknown>): { set: Record<string, string>; keep: string[]; summary: Record<string, string> } | string {
  const slot = integrationSlot(slotId);
  if (!slot || slot.kind === 'keyless' || slot.kind === 'page' || !slot.fields.length) return 'This service has nothing to save.';
  const set: Record<string, string> = {};
  const keep: string[] = [];
  const summary: Record<string, string> = {};
  for (const f of slot.fields) {
    const v = typeof raw[f.key] === 'string' ? (raw[f.key] as string).trim() : '';
    if (!v) { keep.push(f.key); continue; }
    if (v.length > (f.max ?? MAX)) return `${f.label}: the value is too long.`;
    const problem = f.check(v);
    if (problem) return `${f.label}: ${problem}`;
    set[f.key] = v;
    summary[f.key] = f.secret ? maskValue(v) : v;
  }
  if (!Object.keys(set).length) return 'Enter at least one value to save.';
  return { set, keep, summary };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The request an admin approved handlers for the admin app (StaffService IntegrationOps). The typed values are sealed into a
 * draft at once; the request carries only { action, slot, draftId, summary } with secrets masked.
 */
export function integrationOps(cfg: { query: IntegrationQuery; cipher: SealLike; store: IntegrationStore }) {
  const { query, cipher, store } = cfg;
  return {
    async clean(raw: Record<string, unknown>, staffId: string): Promise<Record<string, unknown> | string | null> {
      const slot = integrationSlot(String(raw.slot ?? ''));
      if (!slot || slot.kind === 'page') return null;
      const action = String(raw.action ?? '');
      if (action === 'enable' || action === 'disable') {
        if (slot.kind === 'keyless' && slot.group !== 'Live prices') return null; // the sanctions check is never switched off
        if (slot.kind === 'record') return null; // facts on file are not switched on or off
        return { action, slot: slot.id, name: slot.name };
      }
      if (action === 'clear') {
        if (!slot.fields.length) return null;
        return { action, slot: slot.id, name: slot.name };
      }
      if (action !== 'save') return null;
      const values = raw.values && typeof raw.values === 'object' && !Array.isArray(raw.values) ? (raw.values as Record<string, unknown>) : {};
      const c = cleanIntegrationInput(slot.id, values);
      if (typeof c === 'string') return c;
      await store.refresh();
      const current = store.row(slot.id)?.sealed ?? {};
      const sealed: Record<string, string> = {};
      for (const k of c.keep) if (typeof current[k] === 'string' && current[k]) sealed[k] = current[k]!;
      for (const [k, v] of Object.entries(c.set)) sealed[k] = cipher.encrypt(v, sealAad(slot.id, k));
      const r = await query(`INSERT INTO integration_drafts (slot, sealed, created_by) VALUES ($1, $2::jsonb, $3) RETURNING id`, [slot.id, JSON.stringify(sealed), staffId]);
      return { action: 'save', slot: slot.id, name: slot.name, draftId: String(r[0]!.id), summary: c.summary };
    },
    async apply(p: Record<string, unknown>, requestId: string): Promise<Record<string, unknown>> {
      const slot = integrationSlot(String(p.slot ?? ''));
      if (!slot) throw new Error('unknown integration');
      const done = (await query(`SELECT 1 AS x FROM integration_settings WHERE slot = $1 AND request_id = $2`, [slot.id, requestId])).length > 0;
      if (!done) {
        if (p.action === 'save') {
          if (!UUID.test(String(p.draftId))) throw new Error('bad draft');
          await query(
            `INSERT INTO integration_settings (slot, sealed, enabled, request_id)
             SELECT $1, d.sealed, true, $3 FROM integration_drafts d WHERE d.id = $2::uuid AND d.slot = $1
             ON CONFLICT (slot) DO UPDATE SET sealed = EXCLUDED.sealed, request_id = EXCLUDED.request_id`,
            [slot.id, String(p.draftId), requestId]);
        } else if (p.action === 'enable' || p.action === 'disable') {
          await query(
            `INSERT INTO integration_settings (slot, sealed, enabled, request_id) VALUES ($1, '{}'::jsonb, $2, $3)
             ON CONFLICT (slot) DO UPDATE SET enabled = EXCLUDED.enabled, request_id = EXCLUDED.request_id`,
            [slot.id, p.action === 'enable', requestId]);
        } else if (p.action === 'clear') {
          await query(
            `INSERT INTO integration_settings (slot, sealed, enabled, request_id) VALUES ($1, '{}'::jsonb, true, $2)
             ON CONFLICT (slot) DO UPDATE SET sealed = '{}'::jsonb, request_id = EXCLUDED.request_id`,
            [slot.id, requestId]);
        } else throw new Error('unknown integration action');
        if (!(await query(`SELECT 1 AS x FROM integration_settings WHERE slot = $1 AND request_id = $2`, [slot.id, requestId])).length) throw new Error('the approved values were not found');
      }
      await store.refresh();
      return { integration: slot.id, action: String(p.action) };
    },
  };
}
