/**
 * The back office's services (one each per process). All need PostgreSQL.
 * Money runs here only for staff actions (approve/reject withdrawals, adjustments an admin approves).
 */
import { randomBytes } from 'node:crypto';
import { ContentService, LegalService } from '@helogen/content';
import { MarketConfigService, MarketFeed, decimalToPoints, runtimePriceProviders } from '@helogen/market';
import { IntegrationStore, integrationOps, ReadinessRepo, readinessOps } from '@helogen/config';
import { t } from '@helogen/ui';
import { resolve } from 'node:path';
import { appendFileSync } from 'node:fs';
import { StaffService, StaffRepo, settingsOps } from '@helogen/staff';
import { AccountTypeCatalog, AccountsService, PgAccountsRepo, accountTypesSection, openOnAccount } from '@helogen/accounts';
import { SocialRepo } from '@helogen/social';
import { PricingBook, pricingSections, SpecBook, specsSection, SessionBook, sessionSections, SwapBook, swapSections, RoutingBook, routingSections, TradingService, TradingRepo, houseMaxCentilots, formatVolume, type Category, type TradeAccount, type LiveQuote } from '@helogen/trading';
import { LedgerRepo, MoneyService, ManualProvider, PaymentSettingsRepo, cleanAddress, cleanProvider, newProviderCode, withdrawalLimitSections, withdrawalFeeSections, type ProviderInput } from '@helogen/money';
import { notificationSections } from '@helogen/notify';
import { KycService, KycRepo, FsBlobStore, ClamdScanner, LinkSigner, ListScreener, ManualKycVendor, type BlobStore, type Scanner } from '@helogen/kyc';
import { createHmac } from 'node:crypto';
import { SupportService, SupportRepo, GrowthService, GrowthRepo, ibLevelSections, partnerPlanSections, MarketingService } from '@helogen/support';
import { RateLimiter, MemoryStore, CustomerSecurity, PgCustomerSecurityStore } from '@helogen/identity';
import { customerControlOps } from './customer-control';
import { env } from './env';
import { deps } from './deps';

type FieldCipherLike = { encrypt(plain: string, aad: string): string; decrypt(sealed: string, aad: string): string };
export interface Services { routing: RoutingBook; accountTypes: AccountTypeCatalog; accounts: AccountsService; security: CustomerSecurity; social: SocialRepo; pricing: PricingBook; specs: SpecBook; sessions: SessionBook; swaps: SwapBook; staff: StaffService; money: MoneyService; ledger: LedgerRepo; payments: PaymentSettingsRepo; kyc: KycService; support: SupportService; growth: GrowthService; marketing: MarketingService; content: ContentService; market: { config: MarketConfigService; feed: MarketFeed }; desk: { trading: TradingService; accountFor: (id: string) => Promise<TradeAccount | null>; houseLimitCentilots: number }; payoutFiles: { blobs: BlobStore; scanner: Scanner; cipher: FieldCipherLike }; readinessFiles: BlobStore; integrations: IntegrationStore; readiness: ReadinessRepo; legal: LegalService; query: NonNullable<Awaited<ReturnType<typeof deps>>>['query'] }

// The key changes when the services change shape, so a running dev server builds them again after an update.
const g = globalThis as typeof globalThis & { __helogenAdmin28?: Promise<Services | null> };

export function services(): Promise<Services | null> {
  return (g.__helogenAdmin28 ??= (async () => {
    const d = await deps();
    if (!d || !env.SESSION_SECRET) return null;
    const ledger = new LedgerRepo(d.query);
    const paused = async (key: string) => {
      try { return (await d.query(`SELECT 1 AS x FROM kill_switches WHERE key = $1 AND engaged AND engaged_until > now()`, [key])).length === 1; } catch { return true; }
    };
    const payments = new PaymentSettingsRepo(d.query);
    const limits = { USD: 100_000n, EUR: 100_000n, GBP: 100_000n };
    // Staff decide manual (bank / e-wallet) deposits here; the customer site starts them. Above the limit: an admin approves.
    const manual = new ManualProvider({ query: d.query, enabled: () => true, secondApprovalAboveMinor: limits });
    // KYC is filled in below (it is built after staff); deposits approved here run the same AML rules as the customer site.
    const compliance = { allowance: (id: string) => kyc.allowance(id), afterDeposit: (id: string) => kyc.afterDeposit(id), withdrawalRisk: (id: string, a: bigint, c: string) => kyc.withdrawalRisk(id, a, c) };
    const money = new MoneyService({ repo: ledger, providers: [manual], compliance, controls: { paused, flag: () => false }, approvalLimitMinor: limits });
    // Trading settings (platform brief Phase 1): each section is changed only by a request an admin approved.
    const accountTypes = new AccountTypeCatalog(d.query, 5_000);
    const pricing = new PricingBook(d.query, 5_000);
    const specs = new SpecBook(d.query, 5_000);
    const sessions = new SessionBook(d.query, 5_000);
    const swaps = new SwapBook(d.query, 5_000);
    const routing = new RoutingBook(d.query, 5_000);
    // Every symbol in Markets (on or off), so a spec can be set before a symbol is switched on.
    const tradingRepo = new TradingRepo(d.query);
    const marketSymbols = async () => (await d.query(`SELECT symbol, category FROM market_symbols ORDER BY sort_order, symbol`, [])).map((r) => ({ symbol: String(r.symbol), category: r.category as Category }));
    // API integrations (owner, 2026-12-12): outside-service keys saved on the Admin portal, encrypted, admin-approved.
    const integrations = new IntegrationStore({ query: d.query, cipher: d.cipher, onError: (m) => console.warn(`[integrations] ${m}`) });
    await integrations.refresh();
    // Customer controls (owner, 2026-12-15): the same packages the customer site uses own each change.
    const accounts = new AccountsService({ repo: new PgAccountsRepo(d.query), cipher: d.cipher, catalog: accountTypes, realBalance: (id) => ledger.balanceOfTrading(id), archiveBlock: openOnAccount(d.query) });
    // Sign-in controls see a status and counts only, never a customer secret (identity/src/customer-security.ts).
    const security = new CustomerSecurity(new PgCustomerSecurityStore(d.query));
    const social = new SocialRepo(d.query);
    const origin = new URL(env.ADMIN_ORIGIN);
    const staff = new StaffService({
      repo: new StaffRepo(d.query),
      rp: { id: origin.hostname, origin: origin.origin, get name() { return t('en', 'brand.admin'); } },
      hardwareOnly: env.NODE_ENV === 'production',
      allowedAaguids: env.ADMIN_ALLOWED_AAGUIDS?.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
      devLogin: env.ADMIN_DEV_LOGIN && env.NODE_ENV !== 'production',
      // Email + password like Helogen Trader (owner's request). Development only for now: production keeps security keys.
      passwordLogin: env.ADMIN_DEV_LOGIN && env.NODE_ENV !== 'production',
      limiter: new RateLimiter(d.store ?? new MemoryStore()),
      money: {
        approveWithdrawal: async (s, id) => {
          if (await paused('pause_withdrawals')) return { ok: false };
          const r = await money.approveWithdrawal(s, id);
          return r;
        },
        rejectWithdrawal: (s, id, reason) => money.rejectWithdrawal(s, id, reason),
        adjust: (a) => ledger.adjust(a),
      },
      payments: {
        cleanAddress,
        cleanProvider: (raw) => {
          const c = cleanProvider(raw);
          return typeof c === 'string' ? c : { ...c, minMinor: c.minMinor.toString(), maxMinor: c.maxMinor.toString() };
        },
        newCode: newProviderCode,
        providerExists: async (code) => !!(await payments.provider(code)),
        setDepositAddress: (address, requestId) => payments.setDepositAddress(address, requestId),
        saveProvider: async (code, p, requestId) => {
          const c = cleanProvider(p); // checked again when carried out
          if (typeof c === 'string') throw new Error(c);
          await payments.saveProvider(code, c as ProviderInput, requestId);
        },
        setProviderEnabled: (code, enabled, requestId) => payments.setProviderEnabled(code, enabled, requestId),
      },
      integrations: integrationOps({ query: d.query, cipher: d.cipher, store: integrations }),
      // Production readiness (owner's final brief): an admin confirms outside proof (licence, bank letter, reports).
      readiness: readinessOps({ query: d.query, store: integrations }),
      // Lock / unlock, sign out, 2-step reset, leverage, archive / reinstate, close a copy strategy (owner, 2026-12-15).
      customers: customerControlOps({ security, accounts, social }),
      // Dealing desk (Step 8): close a customer's trade only from an executed request an admin approved.
      positions: {
        describe: async (id) => {
          const p = await tradingRepo.byId(id);
          if (!p || p.status !== 'open') return null;
          const a = (await d.query(`SELECT number FROM trading_accounts WHERE id = $1`, [p.tradingAccountId]))[0];
          return { ticket: p.ticket, symbol: p.symbol, side: p.side, lots: formatVolume(p.volume), account: String(a?.number ?? ''), kind: p.accountKind };
        },
        close: async (id, requestId, requestedBy) => {
          const r = await trading.adminClose(accountFor, id, { closedBy: requestedBy, closeRequestId: requestId });
          if (!r.ok && r.code === 'market') throw new Error('The market is closed or has no fresh price. Run the request again later.');
          if (!r.ok) return { closed: false, reason: r.code };
          return { closed: true, ticket: r.position.ticket, profitMinor: String(r.position.profitMinor ?? ''), currency: r.position.currency, already: r.already };
        },
      },
      settings: settingsOps({ account_types: accountTypesSection(accountTypes), ...pricingSections(pricing), symbol_specs: specsSection(specs, marketSymbols), ...sessionSections(sessions, async () => (await marketSymbols()).map((m) => m.symbol)),
        ...swapSections(swaps, async () => (await marketSymbols()).map((m) => m.symbol), async () => (await accountTypes.fresh()).all().map((t) => t.id), async (id) => Boolean(await pricing.customerExists(id))),
        ...routingSections(routing, async () => (await marketSymbols()).map((m) => m.symbol), async () => (await pricing.allGroups(true)).map((g) => g.code), async (id) => Boolean(await pricing.customerExists(id))),
        ...withdrawalLimitSections(d.query, async (id) => Boolean(await pricing.customerExists(id))), ...withdrawalFeeSections(d.query), ...notificationSections(d.query), ...ibLevelSections(d.query), ...partnerPlanSections(d.query) }),
    });
    const scanner = new ClamdScanner(env.CLAMD_HOST || '127.0.0.1', env.CLAMD_PORT); // real ClamAV only; no answer = upload refused
    const kyc = new KycService({
      repo: new KycRepo(d.query), cipher: d.cipher,
      blobs: new FsBlobStore(env.KYC_STORAGE_DIR || resolve(process.cwd(), '../../.data/kyc')),
      scanner,
      links: new LinkSigner(env.SESSION_SECRET), screener: new ListScreener([]),
      vendor: new ManualKycVendor(),
      sms: { send: async () => { throw new Error('The back office does not send codes'); } },
      pepper: createHmac('sha256', env.SESSION_SECRET).update('halcyon/kyc-pepper/v1').digest('hex'),
    });
    // Support and growth for staff: every staff action is written to the hash-chained audit log.
    const audit = (staffId: string, action: string, target: string, details: Record<string, unknown> = {}) => staff.audit(staffId, action, target, details);
    const support = new SupportService({ repo: new SupportRepo(d.query), cipher: d.cipher, limiter: new RateLimiter(d.store ?? new MemoryStore()), audit });
    const growth = new GrowthService({ repo: new GrowthRepo(d.query), ledger, compliance: { allowance: (id) => kyc.allowance(id) }, audit });
    // Step 21: staff add and archive materials and read campaign numbers; this app never counts clicks (random key).
    const marketing = new MarketingService({ query: d.query, clickKey: randomBytes(32).toString('hex'), inviteCode: (u) => growth.inviteCode(u), audit });
    const content = new ContentService({ query: d.query });
    // Live prices (Phase 10 step 5): the same providers as the customer site, so staff see what customers see.
    const providers = runtimePriceProviders(integrations, { traderMadeMinGapMs: env.TRADERMADE_MIN_GAP_MS, streaming: false }); // staff "check the source" must ask the main source only
    const marketConfig = new MarketConfigService({ query: d.query, providers: providers.map((p) => p.id) });
    const market = { config: marketConfig, feed: new MarketFeed({ config: marketConfig, providers, production: true, minIntervalMs: 1_000, waitOnSnapshot: true }) }; // staff pages are opened now and then: wait for fresh prices
    // Dealing desk (Step 8): the same trade engine as the customer site, for valuing open trades and desk closes only.
    // It never opens trades (realAllowed 'off') and charges no swap here (the trade worker does).
    const accountFor = async (id: string): Promise<TradeAccount | null> => {
      const r = (await d.query(`SELECT id, user_id, number, kind, currency, leverage, status, type_id FROM trading_accounts WHERE id = $1`, [id]))[0];
      if (!r) return null;
      const ty = (await accountTypes.fresh()).find(String(r.type_id));
      if (!ty) return null;
      return { id: String(r.id), userId: String(r.user_id), number: String(r.number), kind: r.kind as 'real' | 'demo', currency: String(r.currency), leverage: Number(r.leverage), status: r.status as 'active' | 'archived',
        stopOutPercent: ty.stopOutPercent, marginCallPercent: ty.marginCallPercent, cent: Boolean(ty.cent), spreadPercent: ty.spreadPercent, commissionPerLotMinor: ty.commissionPerLotCents,
        pricing: await pricing.termsOf(String(r.user_id)), swapFree: await swaps.isSwapFree(String(r.user_id), String(r.type_id)) };
    };
    const trading = new TradingService({ // used by the staff desk close above (only at run time, after this line)
      repo: tradingRepo, ledger,
      prices: {
        async tradeCheck(symbol, intent) {
          const r = await market.feed.tradeCheck(symbol, intent);
          return r.ok ? { ok: true, bidPoints: r.bidPoints, askPoints: r.askPoints, digits: r.digits, ts: r.ts } : { ok: false, reason: r.reason, message: r.message };
        },
        async symbols() {
          const st = await market.config.state();
          return specs.attach(st.symbols.filter((s) => s.enabled).map((s) => ({ symbol: s.symbol, name: s.name, category: s.category as Category, digits: s.digits, trade: s.tradeMode })));
        },
        async quotes() {
          const out = new Map<string, LiveQuote>();
          for (const v of (await market.feed.snapshot()).quotes) {
            const bid = decimalToPoints(v.bid, v.digits, 'down');
            const ask = decimalToPoints(v.ask, v.digits, 'up');
            if (bid !== null && ask !== null) out.set(v.symbol, { bidPoints: bid, askPoints: ask, stale: v.stale, ts: v.ts });
          }
          return out;
        },
      },
      async realAllowed() { return 'off'; },
      sessions,
    });
    const desk = { trading, accountFor, houseLimitCentilots: houseMaxCentilots(process.env.HELOGEN_HOUSE_MAX_LOTS) };
    // Offline payouts (Step 15): proof files (bank slips) are checked, scanned and stored encrypted, beside the documents.
    const payoutFiles = { blobs: new FsBlobStore(resolve(env.KYC_STORAGE_DIR || resolve(process.cwd(), '../../.data/kyc'), '..', 'payout-proofs')), scanner, cipher: d.cipher };
    // Production readiness proof documents (licence, bank letter, pen-test report): scanned, encrypted, own folder.
    const readinessFiles = new FsBlobStore(resolve(env.KYC_STORAGE_DIR || resolve(process.cwd(), '../../.data/kyc'), '..', 'readiness-docs'));
    const readiness = new ReadinessRepo(d.query);
    const legal = new LegalService({ query: d.query, ttlMs: 0 });
    return { routing, desk, accountTypes, accounts, security, social, pricing, specs, sessions, swaps, staff, money, ledger, payments, kyc, support, growth, marketing, content, market, payoutFiles, readinessFiles, integrations, readiness, legal, query: d.query };
  })());
}

/** Development only: staff sign-in links go to the same log file as customer test emails. */
export function devLog(text: string) {
  console.log(text);
  if (process.env.DEV_MAIL_FILE) { try { appendFileSync(process.env.DEV_MAIL_FILE, `${text}\n`); } catch { /* optional */ } }
}
