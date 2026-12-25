// Production readiness (owner's final brief, 2026-12-12): gathers what the system knows about each section and runs the
// automatic checks. Server only (it reads the database, the key ring and outside services).
//
// Checks are read-only and safe to repeat: DNS and HTTPS lookups of the company's own domains (public addresses only,
// never an internal one), public blockchain RPC reads with the code's fixed RPC list, the key-ring status (never a
// key), and database counts. Nothing sends a message, moves money or places a trade. Results never contain a secret.
import { Resolver } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { connect as tlsConnect, type PeerCertificate } from 'node:tls';
import { request as httpRequest } from 'node:http';
import {
  READINESS, readinessState, daysUntil, neededValues, EXPIRY_WARN_DAYS, LIVE_TRADING_CHECKLIST,
  type ReadinessCategory, type ReadinessFacts, type ReadinessState, type ReadinessDocument, type ReadinessEvent,
} from '@helogen/config';
import { LEGAL_DOCS } from '@helogen/content';
import { MAINNET_CONFIG, httpRpc } from '@helogen/money';
import { isAddress, checksumAddress } from '@helogen/money/keccak';
import { env } from './env';
import { deps } from './deps';
import { testIntegration } from './integration-test';
import type { Services } from './services';

export interface CheckResult { ok: boolean; detail: string; data: Record<string, unknown> }
export interface SectionView {
  c: ReadinessCategory;
  state: ReadinessState;
  blockers: string[];
  facts: ReadinessFacts;
  missing: string[];
  docs: ReadinessDocument[];
  check: ReadinessEvent | null;
  lastCheck: ReadinessEvent | null;
  signOff: ReadinessEvent | null;
  signOffStale: boolean;
  warnings: string[];
  liveNote: string | null;
}

const DAY = 86_400_000;
const CHECK_MAX_AGE = 7 * DAY;

/** Every section with its state, newest facts first. One database round per kind of fact. */
export async function readinessSections(s: Services): Promise<SectionView[]> {
  await s.integrations.refresh();
  const [latest, docs, findings, wallet, published, email, sms, tradermade, sifting] = await Promise.all([
    s.readiness.latest(), s.readiness.documents(null), s.readiness.findings(), s.payments.depositAddress(), s.legal.publishedSlugs(),
    s.integrations.get('email'), s.integrations.get('sms'), s.integrations.get('tradermade'), s.integrations.get('siftingio'),
  ]);
  const now = Date.now();
  return READINESS.map((c) => {
    const l = latest.get(c.id) ?? { check: null, signOff: null, lastDoc: null };
    const v = neededValues(c, s.integrations);
    const views = c.slots.map((x) => s.integrations.view(x.id));
    const lastChange = Math.max(0, ...views.map((x) => x?.updatedAt?.getTime() ?? 0));
    const mine = docs.filter((d) => d.category === c.id);
    const warnings: string[] = [];
    let docsHave = 0; let docsExpired = 0; let docsNeeded = 0;
    for (const k of c.documents) {
      const d = mine.find((x) => x.docKind === k.kind); // newest first
      const days = daysUntil(d?.expiresOn, now);
      if (d && days !== null && days < 0) { if (k.required) docsExpired++; warnings.push(`${k.label} expired ${-days} day(s) ago.`); }
      else if (d && days !== null && days <= EXPIRY_WARN_DAYS) warnings.push(`${k.label} expires in ${days} day(s).`);
      if (!k.required) continue;
      docsNeeded++;
      if (d && (days === null || days >= 0)) docsHave++;
    }
    // A licence or contract date typed in counts the same as a document date.
    const valueDate = (slot: string, key: string, label: string) => {
      const f = s.integrations.view(slot)?.fields.find((x) => x.key === key);
      const days = daysUntil(f?.shown, now);
      if (days === null) return;
      if (days < 0) { docsExpired++; warnings.push(`${label} passed ${-days} day(s) ago.`); }
      else if (days <= EXPIRY_WARN_DAYS) warnings.push(`${label} is in ${days} day(s).`);
    };
    if (c.id === 'licence') valueDate('broker_licence', 'expiresOn', 'Licence expiry');
    if (c.id === 'feed') valueDate('price_feed_contract', 'renewsOn', 'Feed contract renewal');
    const checkCurrent = l.check && l.check.at.getTime() >= lastChange && now - l.check.at.getTime() < CHECK_MAX_AGE ? l.check : null;
    const signedAt = l.signOff?.kind === 'verified' ? l.signOff.at.getTime() : null;
    const signOffStale = signedAt !== null && signedAt < lastChange;
    const verified = signedAt !== null && !signOffStale && docsHave >= docsNeeded && docsExpired === 0;
    const off = views.some((x) => x?.state === 'off');
    let live: boolean; let liveNote: string | null = null;
    switch (c.id) {
      case 'licence': case 'company': case 'hosting': live = verified; break;
      case 'wallet': live = Boolean(wallet); liveNote = wallet ? `Deposits go to ${wallet.address}.` : 'No deposit address yet.'; break;
      case 'feed': live = tradermade.on && Boolean(checkCurrent?.ok); liveNote = `${tradermade.on ? 'TraderMade key is in use.' : 'Forex, metals and oil use free public sources until a paid feed key is saved (display rights not confirmed).'}${sifting.on ? ' SiftingIO key in use for the home page charts.' : ''}`; break;
      case 'messaging': live = email.on && sms.on; liveNote = `Email ${email.on ? 'on' : 'off'} · SMS ${sms.on ? 'on' : 'off'}${email.on && sms.on ? '' : ' (keys missing, or MAIL_PROVIDER or SMS_PROVIDER not set)'}.`; break;
      case 'domains': live = Boolean(checkCurrent?.ok); break;
      case 'vault': live = Boolean(checkCurrent?.ok) && env.NODE_ENV === 'production'; liveNote = env.NODE_ENV === 'production' ? null : 'Development: keys come from the local .env file. Production uses the hosting company\'s secret manager.'; break;
      case 'passkeys': live = Boolean(checkCurrent?.ok); break;
      case 'pentest': live = verified && !findings.some((f) => (f.severity === 'critical' || f.severity === 'high') && f.status !== 'retest_passed' && f.status !== 'accepted'); break;
      case 'legal': live = LEGAL_DOCS.filter((d) => d.at.length).every((d) => published.has(d.slug)); liveNote = `${published.size} of ${LEGAL_DOCS.length} documents published.`; break;
      case 'terminal': live = realTradingOn(); liveNote = live ? 'Real-account trading is ON (internal execution at live prices; the owner\'s decision of 2026-12-08). Demo trading is always on.' : 'Real-account trading is OFF (HELOGEN_REAL_TRADING=off). Demo trading is on.'; break;
      default: live = false;
    }
    const facts: ReadinessFacts = {
      have: v.have, needed: v.needed, docsHave, docsNeeded, docsExpired, anything: v.have > 0 || mine.length > 0 || views.some((x) => x?.state === 'saved'),
      off, check: checkCurrent ? { ok: Boolean(checkCurrent.ok) } : null, verified, withdrawn: l.signOff?.kind === 'withdrawn', live,
    };
    const r = readinessState(c, facts);
    if (signOffStale) r.blockers.unshift('The details changed after the sign-off. An admin must sign off again.');
    return { c, state: r.state, blockers: r.blockers, facts, missing: v.missing, docs: mine, check: checkCurrent, lastCheck: l.check, signOff: l.signOff, signOffStale, warnings, liveNote };
  });
}

/** The real-trading switch, read the same way as the customer site (flag default ON unless HELOGEN_REAL_TRADING=off). */
export function realTradingOn(): boolean { return process.env.HELOGEN_REAL_TRADING !== 'off'; }

/* ---------------- Automatic checks ---------------- */

const resolver = () => { const r = new Resolver({ timeout: 3_000, tries: 2 }); return r; };
// Addresses a company domain must never point a check at (SSRF guard): private, loopback, link-local, reserved.
const BLOCKED = (() => {
  const b = new BlockList();
  for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) b.addSubnet(net, bits, 'ipv4');
  for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['2001:db8::', 32], ['ff00::', 8]] as const) b.addSubnet(net, bits, 'ipv6');
  return b;
})();
export function publicAddress(ip: string): boolean {
  const v = isIP(ip);
  return v === 4 ? !BLOCKED.check(ip, 'ipv4') : v === 6 ? !BLOCKED.check(ip, 'ipv6') : false;
}
async function publicIps(host: string): Promise<{ ips: string[]; refused: string[] }> {
  const r = resolver();
  const [a, aaaa] = await Promise.all([r.resolve4(host).catch(() => [] as string[]), r.resolve6(host).catch(() => [] as string[])]);
  const all = [...a, ...aaaa];
  return { ips: all.filter(publicAddress), refused: all.filter((ip) => !publicAddress(ip)) };
}
function tlsInfo(ip: string, host: string): Promise<{ authorized: boolean; error: string | null; validTo: number | null; issuer: string | null }> {
  return new Promise((resolve) => {
    const sock = tlsConnect({ host: ip, port: 443, servername: host, timeout: 5_000, rejectUnauthorized: false, ALPNProtocols: ['http/1.1'] }, () => {
      const cert = sock.getPeerCertificate() as PeerCertificate;
      const validTo = cert?.valid_to ? Date.parse(cert.valid_to) : null;
      resolve({ authorized: sock.authorized, error: sock.authorized ? null : String(sock.authorizationError ?? 'not trusted'), validTo: Number.isNaN(validTo) ? null : validTo, issuer: cert?.issuer?.O ? String(cert.issuer.O).slice(0, 80) : null });
      sock.end();
    });
    const fail = (why: string) => { resolve({ authorized: false, error: why, validTo: null, issuer: null }); sock.destroy(); };
    sock.on('timeout', () => fail('timed out'));
    sock.on('error', (e) => fail((e as NodeJS.ErrnoException).code ?? 'connection failed'));
  });
}
function httpRedirect(ip: string, host: string): Promise<string | null> {
  return new Promise((resolve) => {
    const req = httpRequest({ host: ip, port: 80, method: 'HEAD', path: '/', headers: { host }, timeout: 5_000 }, (res) => {
      const loc = res.headers.location ?? '';
      res.resume();
      resolve(res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && (loc === `https://${host}` || loc.startsWith(`https://${host}/`)) ? null : `http:// answers ${res.statusCode ?? '?'} without a redirect to https`);
    });
    req.on('timeout', () => { req.destroy(); resolve('http:// did not answer'); });
    req.on('error', () => resolve('http:// is closed (fine if only https is served)'));
    req.end();
  });
}

async function checkDomains(s: Services): Promise<CheckResult> {
  const v = s.integrations.view('domains');
  const names = Object.fromEntries((v?.fields ?? []).filter((f) => f.shown).map((f) => [f.key, f.shown.toLowerCase()]));
  const list = Object.entries(names);
  if (list.length < 5) return { ok: false, detail: 'Save all five domains first.', data: {} };
  const dupes = new Set(list.map(([, h]) => h)).size !== list.length;
  const out = await Promise.all(list.map(async ([role, host]) => {
    const { ips, refused } = await publicIps(host);
    if (refused.length) return { role, host, ok: false, note: 'points at a private or reserved address (refused)' };
    if (!ips.length) return { role, host, ok: false, note: 'no DNS record yet' };
    const t = await tlsInfo(ips[0]!, host);
    if (!t.authorized) return { role, host, ok: false, note: `HTTPS not valid (${t.error})` };
    const days = t.validTo ? Math.floor((t.validTo - Date.now()) / DAY) : null;
    const redirect = await httpRedirect(ips[0]!, host);
    const ok = days !== null && days >= 14;
    return { role, host, ok, days, issuer: t.issuer, note: `${ok ? 'HTTPS valid' : 'certificate expires soon'}${days !== null ? `, ${days} days left` : ''}${redirect ? `; ${redirect}` : ''}` };
  }));
  const ok = !dupes && out.every((x) => x.ok);
  const bad = out.filter((x) => !x.ok);
  return { ok, detail: dupes ? 'Two roles use the same domain. Each portal needs its own.' : ok ? `All five domains answer with valid HTTPS (soonest expiry ${Math.min(...out.map((x) => (x as { days?: number }).days ?? 999))} days).` : bad.map((x) => `${x.role} (${x.host}): ${x.note}`).join(' · ').slice(0, 590), data: { domains: out } };
}

function fromDomain(from: string | undefined): string | null {
  const m = /@([a-z0-9.-]+\.[a-z]{2,})>?\s*$/i.exec(from ?? '');
  return m ? m[1]!.toLowerCase() : null;
}
async function checkEmailDns(s: Services): Promise<CheckResult> {
  const a = await s.integrations.get('email');
  const domain = fromDomain(a.values.from);
  if (!domain) return { ok: false, detail: 'Save the From address first (its domain is checked).', data: {} };
  const r = resolver();
  const txt = async (name: string) => (await r.resolveTxt(name).catch(() => [] as string[][])).map((x) => x.join(''));
  const [root, send, dkim, dmarc] = await Promise.all([txt(domain), txt(`send.${domain}`), txt(`resend._domainkey.${domain}`), txt(`_dmarc.${domain}`)]);
  const spf = [...root, ...send].some((x) => /^v=spf1\b/i.test(x));
  const hasDkim = dkim.some((x) => /p=[A-Za-z0-9+/=]{20,}/.test(x));
  const dmarcRec = dmarc.find((x) => /^v=DMARC1\b/i.test(x)) ?? null;
  const policy = dmarcRec ? /;\s*p=(none|quarantine|reject)/i.exec(dmarcRec)?.[1]?.toLowerCase() ?? null : null;
  const ok = spf && hasDkim && Boolean(dmarcRec);
  const parts = [`SPF ${spf ? 'found' : 'missing'}`, `DKIM (resend._domainkey) ${hasDkim ? 'found' : 'missing'}`, `DMARC ${dmarcRec ? `found (p=${policy ?? '?'})` : 'missing'}`];
  return { ok, detail: `${domain}: ${parts.join(' · ')}${ok && policy === 'none' ? '. Tip: move DMARC to p=quarantine once mail flows.' : ''}`, data: { domain, spf, dkim: hasDkim, dmarc: policy } };
}

const SYMBOL = '0x95d89b41';
const DECIMALS = '0x313ce567';
function abiString(hex: unknown): string | null {
  if (typeof hex !== 'string' || !/^0x[0-9a-f]*$/i.test(hex)) return null;
  const b = Buffer.from(hex.slice(2), 'hex');
  if (b.length === 32) return b.toString('utf8').replace(/\0+$/, '') || null; // bytes32 style
  if (b.length < 96) return null;
  const len = Number(BigInt(`0x${b.subarray(32, 64).toString('hex')}`));
  return len > 0 && len <= 32 ? b.subarray(64, 64 + len).toString('utf8') : null;
}
async function checkWallet(s: Services): Promise<CheckResult> {
  const w = await s.payments.depositAddress();
  const data: Record<string, unknown> = {};
  const problems: string[] = [];
  if (!w) problems.push('No deposit address set (Deposit wallet page).');
  else if (!isAddress(w.address)) problems.push('The saved address is not a valid EVM address.');
  else data.address = checksumAddress(w.address);
  const rpc = httpRpc({ timeoutMs: 6_000, tries: 2 });
  const nets = await Promise.all(MAINNET_CONFIG.networks.map(async (n) => {
    try {
      const id = Number(BigInt(String(await rpc(n.rpcUrl, 'eth_chainId', []))));
      const tokens = await Promise.all(MAINNET_CONFIG.tokens.filter((t) => t.network === n.key).map(async (t) => {
        const [sym, dec] = await Promise.all([rpc(n.rpcUrl, 'eth_call', [{ to: t.contract, data: SYMBOL }, 'latest']), rpc(n.rpcUrl, 'eth_call', [{ to: t.contract, data: DECIMALS }, 'latest'])]);
        const symbol = abiString(sym); const decimals = typeof dec === 'string' ? Number(BigInt(dec)) : null;
        // The contract address is the identity; the symbol is only a sanity check. Tether's in-place upgrade to
        // USDT0 renamed USDT on Polygon (USDT0) and Arbitrum (USD\u20AE0): same contract, so both names are accepted.
        const symOk = symbol === t.symbol || (t.symbol === 'USDT' && (symbol === 'USDT0' || symbol === 'USD\u20AE0'));
        return { symbol: t.symbol, contract: t.contract, onChainSymbol: symbol, decimals, ok: symOk && decimals === t.decimals };
      }));
      return { network: n.name, chainId: n.chainId, answered: id, ok: id === n.chainId && tokens.every((t) => t.ok), tokens };
    } catch {
      return { network: n.name, chainId: n.chainId, answered: null, ok: false, tokens: [] };
    }
  }));
  data.networks = nets;
  for (const n of nets) {
    if (n.answered === null) problems.push(`${n.network}: the public RPC did not answer (try again).`);
    else if (n.answered !== n.chainId) problems.push(`${n.network}: RPC answered chain ${n.answered}, expected ${n.chainId}.`);
    for (const t of n.tokens.filter((x) => !x.ok)) problems.push(`${n.network} ${t.symbol}: contract answered ${t.onChainSymbol ?? '?'} / ${t.decimals ?? '?'} decimals.`);
  }
  const tokenCount = nets.reduce((m, n) => m + n.tokens.length, 0);
  return { ok: problems.length === 0, detail: problems.length ? problems.join(' ').slice(0, 590) : `Address valid (${String(data.address)}). ${nets.length} networks and ${tokenCount} token contracts confirmed on chain just now.`, data };
}

async function checkFeed(s: Services): Promise<CheckResult> {
  const snap = await s.market.feed.staffSnapshot();
  const enabled = snap.quotes.filter((q) => q.enabled);
  const stale = enabled.filter((q) => q.stale).map((q) => q.symbol);
  const missing = snap.missing;
  const ok = snap.status === 'live' && !stale.length && !missing.length;
  // A paid feed is either TraderMade or Twelve Data (2026-12-14).
  const tm = await Promise.all([s.integrations.get('tradermade'), s.integrations.get('twelvedata')]).then(([a, b]) => ({ on: a.on || b.on, name: b.on ? 'Twelve Data' : 'TraderMade' }));
  return {
    ok,
    detail: ok ? `${enabled.length} symbols live.${tm.on ? ' Paid feed key in use.' : ''}` : `Feed ${snap.status}. ${missing.length ? `No price: ${missing.join(', ')}. ` : ''}${stale.length ? `Delayed: ${stale.join(', ')}.` : ''}${!tm.on && missing.length ? ' A paid feed key gives the missing symbols prices.' : ''}`.slice(0, 590),
    data: { status: snap.status, live: enabled.length - stale.length, stale, missing, providers: snap.providers.map((p) => ({ id: p.id, live: p.live, breaker: p.breaker, used: p.used })) },
  };
}

async function checkVault(s: Services): Promise<CheckResult> {
  const ids = (env.FIELD_KEYS ?? '').split(',').map((p) => p.trim().split(':')[0]).filter((x): x is string => Boolean(x && /^k\d+$/.test(x)));
  const current = env.FIELD_KEY_ID;
  const rows = await s.query(`SELECT sealed FROM integration_settings UNION ALL SELECT sealed FROM integration_drafts`, []);
  let sealed = 0; let old = 0;
  for (const r of rows) for (const v of Object.values((r.sealed ?? {}) as Record<string, unknown>)) {
    if (typeof v !== 'string' || !v) continue;
    sealed++; if (!v.startsWith(`${current}:`)) old++;
  }
  const sessionOk = (env.SESSION_SECRET ?? '').length >= 32;
  const prod = env.NODE_ENV === 'production';
  const problems: string[] = [];
  if (!ids.includes(current)) problems.push('The current key id is not in the key ring.');
  if (old) problems.push(`${old} saved value(s) use an older key: re-save them after rotating.`);
  if (!sessionOk) problems.push('SESSION_SECRET is missing or shorter than 32 characters.');
  if (prod && env.ADMIN_DEV_LOGIN) problems.push('Development sign-in is on in production.');
  return {
    ok: problems.length === 0,
    detail: problems.length ? problems.join(' ') : `Key ring: ${ids.length} key(s), current ${current}. ${sealed} saved value(s), all on the current key. ${prod ? 'Production.' : 'Development (.env file).'}`,
    data: { keys: ids.length, current, sealed, old, sessionSecret: sessionOk, production: prod },
  };
}

async function checkStaffKeys(_s: Services): Promise<CheckResult> {
  const d = await deps();
  const rows = d ? await d.query(
    `SELECT u.name, (SELECT count(*) FROM staff_passkeys p WHERE p.staff_id = u.id)::int AS keys FROM staff_users u WHERE u.status = 'active' ORDER BY u.created_at`, []) : [];
  const total = rows.length;
  const withKey = rows.filter((r) => Number(r.keys) >= 1).length;
  const spare = rows.filter((r) => Number(r.keys) >= 2).length;
  const without = rows.filter((r) => Number(r.keys) < 1).map((r) => String(r.name)).slice(0, 8);
  const ok = total > 0 && withKey === total;
  return { ok, detail: `${withKey} of ${total} active staff have a security key; ${spare} have a spare.${without.length ? ` Without a key: ${without.join(', ')}.` : ''}${env.NODE_ENV === 'production' ? '' : ' (Development also allows passwords; production does not.)'}`.slice(0, 590), data: { total, withKey, spare } };
}

async function checkLegal(s: Services): Promise<CheckResult> {
  const pub = await s.legal.publishedSlugs();
  const needed = LEGAL_DOCS.filter((d) => d.at.length);
  const missing = needed.filter((d) => !pub.has(d.slug)).map((d) => d.title);
  return { ok: missing.length === 0, detail: missing.length ? `Not published yet: ${missing.join(', ')}.` : `All ${needed.length} customer documents are published.`, data: { published: [...pub], missing } };
}

async function checkHealth(s: Services): Promise<CheckResult> {
  const d = await deps();
  const parts: string[] = []; let ok = true;
  try {
    const m = (await s.query(`SELECT count(*)::int AS n, max(name) AS last FROM schema_migrations`, []))[0]!;
    parts.push(`Database answers; ${m.n} migrations applied (last ${String(m.last)})`);
  } catch { ok = false; parts.push('Database did not answer'); }
  try { await d?.store.get('readiness:health'); parts.push(env.REDIS_URL ? 'Redis answers' : 'No Redis (memory store; production needs Redis)'); if (!env.REDIS_URL && env.NODE_ENV === 'production') ok = false; }
  catch { ok = false; parts.push('Redis did not answer'); }
  try { const r = await s.payoutFiles.scanner.scan(Buffer.from('readiness health check')); parts.push(r.clean ? 'Virus scanner answers' : 'Virus scanner flagged a clean test'); if (!r.clean) ok = false; }
  catch { ok = false; parts.push('Virus scanner did not answer'); }
  return { ok, detail: `${parts.join('. ')}.`, data: {} };
}

function checkRestore(s: Services): CheckResult {
  const f = s.integrations.view('hosting')?.fields.find((x) => x.key === 'lastRestoreTest');
  const days = daysUntil(f?.shown, Date.now());
  if (days === null) return { ok: false, detail: 'Save the date of the last restore test.', data: {} };
  const ago = -days;
  return { ok: ago >= 0 && ago <= 90, detail: ago < 0 ? 'The restore test date is in the future.' : ago <= 90 ? `Last restore test ${ago} day(s) ago.` : `Last restore test ${ago} days ago. Test a restore at least every 90 days.`, data: { daysAgo: ago } };
}

function checkLicence(s: Services): CheckResult {
  const f = s.integrations.view('broker_licence')?.fields.find((x) => x.key === 'expiresOn');
  const days = daysUntil(f?.shown, Date.now());
  if (days === null) return { ok: false, detail: 'Save the licence expiry date.', data: {} };
  return { ok: days >= 0, detail: days < 0 ? `The licence expired ${-days} day(s) ago.` : `The licence is valid for ${days} more day(s)${days <= EXPIRY_WARN_DAYS ? ': start the renewal now' : ''}.`, data: { days } };
}

async function checkFindings(s: Services): Promise<CheckResult> {
  const f = await s.readiness.findings();
  const open = f.filter((x) => (x.severity === 'critical' || x.severity === 'high') && x.status !== 'retest_passed' && x.status !== 'accepted');
  return { ok: open.length === 0, detail: open.length ? `${open.length} critical or high finding(s) not closed by a retest: ${open.map((x) => x.ref).join(', ')}.` : `${f.length} finding(s) on file; no critical or high finding is open.`, data: { total: f.length, open: open.length } };
}

/** The live-trading checklist items the system can check itself. */
export async function terminalChecklist(s: Services, sections: SectionView[]): Promise<{ id: string; label: string; auto: boolean; ok: boolean | null; note: string }[]> {
  const [noSpec, sessionRows, switches, snap] = await Promise.all([
    s.query(`SELECT m.symbol FROM market_symbols m WHERE m.enabled AND NOT EXISTS (SELECT 1 FROM symbol_specs x WHERE x.symbol = m.symbol)`, []),
    s.query(`SELECT count(*)::int AS n FROM market_sessions`, []),
    s.staff.switches(), s.market.feed.staffSnapshot(),
  ]);
  // A paid feed is either TraderMade or Twelve Data (2026-12-14).
  const tm = await Promise.all([s.integrations.get('tradermade'), s.integrations.get('twelvedata')]).then(([a, b]) => ({ on: a.on || b.on, name: b.on ? 'Twelve Data' : 'TraderMade' }));
  const by = (id: string) => sections.find((x) => x.c.id === id)!;
  const signed = (id: string) => ['active', 'ready_for_activation'].includes(by(id).state);
  const routing = await s.query(`SELECT count(*)::int AS n FROM routing_rules WHERE book = 'a' AND active`, []).catch(() => [{ n: 0 }]);
  const aBook = Number(routing[0]?.n ?? 0) > 0;
  const bridge = await s.query(`SELECT count(*)::int AS n FROM bridge_accounts`, []).catch(() => [{ n: 0 }]);
  const mt = Number(bridge[0]?.n ?? 0) > 0;
  const stale = snap.quotes.filter((q) => q.enabled && q.stale).length;
  const r: Record<string, { ok: boolean | null; note: string }> = {
    feed_live: { ok: snap.status === 'live' && !snap.missing.length && !stale, note: `Feed ${snap.status}${snap.missing.length ? `; no price: ${snap.missing.join(', ')}` : ''}${stale ? `; ${stale} delayed` : ''}` },
    feed_paid: { ok: tm.on, note: tm.on ? `${tm.name} key in use` : 'No paid feed key yet' },
    specs: { ok: noSpec.length === 0, note: noSpec.length ? `No spec: ${noSpec.map((x) => String(x.symbol)).join(', ')}` : 'Every enabled symbol has a spec' },
    sessions: { ok: Number(sessionRows[0]?.n ?? 0) > 0, note: `${Number(sessionRows[0]?.n ?? 0)} trading-hour rules` },
    house_limit: { ok: s.desk.houseLimitCentilots > 0, note: `${s.desk.houseLimitCentilots / 100} lots per symbol${process.env.HELOGEN_HOUSE_MAX_LOTS ? '' : ' (default)'}` },
    kill_switches: { ok: switches.length > 0, note: `${switches.length} switches, ${switches.filter((x) => x.engaged).length} engaged` },
    nid_gate: { ok: true, note: 'Built in: real accounts trade only after the NID is approved' },
    idempotency: { ok: true, note: 'Built in: unique key per order; duplicates return the first result' },
    margin: { ok: null, note: 'Needs a person: test margin call and stop-out on a demo account' },
    reconciliation: { ok: null, note: 'Needs a person: daily report on the Regulator reports page' },
    licence: { ok: signed('licence'), note: by('licence').state.replace(/_/g, ' ') },
    client_money: { ok: signed('company'), note: by('company').state.replace(/_/g, ' ') },
    legal: { ok: by('legal').state === 'active' || by('legal').state === 'ready_for_activation', note: by('legal').liveNote ?? '' },
    pentest: { ok: signed('pentest'), note: by('pentest').state.replace(/_/g, ' ') },
    backups: { ok: signed('hosting'), note: by('hosting').state.replace(/_/g, ' ') },
    lp: aBook ? { ok: by('lp').state === 'active', note: 'A-book rules exist: the LP must be connected' } : { ok: null, note: 'Not needed while every trade is B-book' },
    mt5: mt ? { ok: by('mt5').state === 'active', note: 'Bridge accounts exist: the MT5 bridge must be connected' } : { ok: null, note: 'Not needed until MetaTrader is offered' },
    owner: { ok: null, note: 'Needs the owner\'s written go-ahead' },
  };
  return LIVE_TRADING_CHECKLIST.map((i) => ({ ...i, ...(r[i.id] ?? { ok: null, note: '' }) }));
}

async function checkTerminal(s: Services): Promise<CheckResult> {
  const list = await terminalChecklist(s, await readinessSections(s));
  const tech = ['feed_live', 'specs', 'sessions', 'house_limit', 'kill_switches', 'nid_gate', 'idempotency'];
  const bad = list.filter((i) => tech.includes(i.id) && i.ok === false);
  const done = list.filter((i) => i.ok === true).length;
  return { ok: bad.length === 0, detail: bad.length ? `Technical items failing: ${bad.map((i) => `${i.label} (${i.note})`).join('; ')}`.slice(0, 590) : `Technical items pass. ${done} of ${list.length} checklist items done; the rest need outside proof or a person.`, data: { items: list.map((i) => ({ id: i.id, ok: i.ok })) } };
}

const RUNNERS: Record<string, (s: Services) => Promise<CheckResult> | CheckResult> = {
  licence_expiry: checkLicence,
  wallet_onchain: checkWallet,
  feed_live: checkFeed,
  email_key: async (s) => { const r = await testIntegration(s.integrations, 'email'); return { ok: r.ok, detail: r.message, data: {} }; },
  email_dns: checkEmailDns,
  domains_https: checkDomains,
  system_health: checkHealth,
  restore_recent: checkRestore,
  vault_keys: checkVault,
  pentest_findings: checkFindings,
  staff_keys: checkStaffKeys,
  legal_published: checkLegal,
  terminal_live: checkTerminal,
};

/** Runs a section's checks, stores one combined result, and returns it. Never throws (a crash is a failed check). */
export async function runSectionChecks(s: Services, c: ReadinessCategory, staffId: string | null): Promise<CheckResult | null> {
  if (!c.checks.length) return null;
  const parts = await Promise.all(c.checks.map(async (id) => {
    try { return { id, ...(await RUNNERS[id]!(s)) }; }
    catch (e) { return { id, ok: false, detail: `The check could not run (${(e as Error).name}). Try again.`, data: {} }; }
  }));
  const ok = parts.every((p) => p.ok);
  const detail = parts.map((p) => p.detail).join(' | ').slice(0, 600);
  const data = Object.fromEntries(parts.map((p) => [p.id, { ok: p.ok, ...p.data }]));
  await s.readiness.addCheck(c.id, ok, detail, data, staffId);
  return { ok, detail, data };
}
