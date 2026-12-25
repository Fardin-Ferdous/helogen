/**
 * The one KycService for this server process. Needs PostgreSQL (no memory version on purpose).
 *
 * Identity is the NID, checked BY A PERSON in the Admin CMS (ManualKycVendor): nothing on this website can approve
 * a verification. Phone codes go out by SMS (BulkSMSBD) when SMS_PROVIDER is set; development without it writes
 * them to the terminal and logs/dev-mail.log (development only). Uploads are scanned by ClamAV (infra/docker).
 */
import { appendFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { resolve } from 'node:path';
import { KycService, KycRepo, FsBlobStore, ClamdScanner, LinkSigner, RemoteListScreener, parseUnConsolidated, UN_CONSOLIDATED_URL, ManualKycVendor, BulkSmsBdSender, type PhoneSender, type DemoKycVendor } from '@helogen/kyc';
import { RateLimiter } from '@helogen/identity';
import { t } from '@helogen/ui';
import { env } from './env';
import { deps } from './deps';
import { integrations } from './integrations';

const devSms: PhoneSender = {
  async send(to, text) {
    if (env.NODE_ENV === 'production') throw new Error('No SMS gateway configured');
    const line = `\n[dev-sms] ${new Date().toISOString()} → ${to.slice(0, 4)}…${to.slice(-3)}\n${text}\n`;
    console.log(line);
    if (process.env.DEV_MAIL_FILE) { try { appendFileSync(process.env.DEV_MAIL_FILE, line); } catch { /* optional */ } }
  },
};

// The SMS key is read for every message (API integrations page, or SMS_* in the environment), so a key an admin adds
// works at once, without a restart.
let built: { sig: string; sender: BulkSmsBdSender } | null = null;
const smsSender: PhoneSender = {
  async send(to, text) {
    const a = await (await integrations()).get('sms');
    if (!a.on) return devSms.send(to, text);
    const sig = createHmac('sha256', 'sms').update(`${a.values.apiKey}\n${a.values.senderId}`).digest('hex');
    if (built?.sig !== sig) built = { sig, sender: new BulkSmsBdSender({ apiKey: a.values.apiKey!, senderId: a.values.senderId! }) };
    return built.sender.send(to, text);
  },
};

/** Real sanctions screening: the UN Security Council consolidated list, downloaded and refreshed daily. */
let screener: RemoteListScreener | null = null;
export function sanctionsScreener(): RemoteListScreener {
  return (screener ??= new RemoteListScreener({
    sources: [{ url: UN_CONSOLIDATED_URL, parse: parseUnConsolidated }],
    onError: (msg) => console.warn(`[kyc] sanctions list: ${msg}`),
  }));
}

// `demo` stays null: the old test vendor (with a self-service Approve button) is no longer used.
const g = globalThis as typeof globalThis & { __helogenKyc4?: Promise<{ kyc: KycService; demo: DemoKycVendor | null } | null> };

export function kyc() {
  return (g.__helogenKyc4 ??= (async () => {
    const d = await deps();
    if (!d.query || !env.SESSION_SECRET) return null;
    // Default folder: <project>/.data/kyc (the dev server runs inside apps/client-app).
    const dir = env.KYC_STORAGE_DIR || resolve(process.cwd(), '../../.data/kyc');
    const svc = new KycService({
      repo: new KycRepo(d.query),
      cipher: d.cipher,
      blobs: new FsBlobStore(dir),
      scanner: new ClamdScanner(env.CLAMD_HOST || '127.0.0.1', env.CLAMD_PORT), // real ClamAV only; no answer = upload refused
      links: new LinkSigner(env.SESSION_SECRET),
      screener: sanctionsScreener(),
      vendor: new ManualKycVendor(),
      sms: smsSender,
      brand: () => t('en', 'brand.site'),
      // Separate from the session secret's other uses by its own label.
      pepper: createHmac('sha256', env.SESSION_SECRET).update('halcyon/kyc-pepper/v1').digest('hex'),
      limiter: new RateLimiter(d.store),
    });
    return { kyc: svc, demo: null as DemoKycVendor | null };
  })());
}
