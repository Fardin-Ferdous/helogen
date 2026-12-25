// MetaMask deposits in the background: every 15 seconds re-checks payments waiting for confirmations and credits
// the ones that are final, so a customer who closed the page still gets the money. Safe to run several at once
// (claims and credits are conditional updates; the ledger entry has a fixed key).
import { existsSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { withRetry, FieldCipher, type Query } from '../packages/identity/src/index.ts';
import { KycService, KycRepo, FsBlobStore, ClamdScanner, LinkSigner, ListScreener, ManualKycVendor } from '../packages/kyc/src/index.ts';
import { LedgerRepo } from '../packages/money/src/repo.ts';
import { MoneyService } from '../packages/money/src/service.ts';
import { OnchainProvider, MAINNET_CONFIG, type OnchainConfig } from '../packages/money/src/onchain.ts';
import { PaymentSettingsRepo } from '../packages/money/src/manual.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL;
const keys = process.env.FIELD_KEYS;
const secret = process.env.SESSION_SECRET;
if (!url || !keys || !secret) { console.log('MetaMask deposit checker is off (needs DATABASE_URL, FIELD_KEYS and SESSION_SECRET)'); process.exit(0); }
const production = process.env.NODE_ENV === 'production';
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
const pg = require('pg') as { Pool: new (o: { connectionString: string; max: number }) => { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> } };
const pool = new pg.Pool({ connectionString: url, max: 3 });
const q: Query = withRetry(async (s, p) => (await pool.query(s, p as unknown[])).rows, { tries: 12 });

const config: OnchainConfig = process.env.CRYPTO_NETWORKS_JSON ? (JSON.parse(process.env.CRYPTO_NETWORKS_JSON) as OnchainConfig) : MAINNET_CONFIG;
// Each checkout keeps the address it was given; the current one (Admin CMS) is only needed for new checkouts.
const settings = new PaymentSettingsRepo(q);
let address: string | null = null;
const onchain = new OnchainProvider({ query: q, config, companyAddress: () => address, secret: createHmac('sha256', keys).update('onchain-payer-v1').digest('hex'), enabled: () => true, production });
const repo = new LedgerRepo(q);
// The anti-money-laundering rules after a deposit run through the KYC service, same as on the website. This process
// never reads documents or sends codes; those parts exist only because the service needs them.
const ring = Object.fromEntries(keys.split(',').map((p) => p.trim().split(':') as [string, string]));
const kyc = new KycService({
  repo: new KycRepo(q), cipher: new FieldCipher(ring, process.env.FIELD_KEY_ID ?? Object.keys(ring)[0]!),
  blobs: new FsBlobStore(process.env.KYC_STORAGE_DIR || resolve('.data/kyc')), scanner: new ClamdScanner(process.env.CLAMD_HOST || '127.0.0.1', 3310),
  links: new LinkSigner(secret), screener: new ListScreener([]), vendor: new ManualKycVendor(),
  sms: { send: async () => { throw new Error('the deposit checker sends no codes'); } },
  pepper: createHmac('sha256', secret).update('halcyon/kyc-pepper/v1').digest('hex'),
});
const money = new MoneyService({ repo, providers: [onchain], compliance: kyc, controls: { paused: async () => false, flag: () => false } });

console.log('MetaMask deposit checker running (every 15 s)');
for (;;) {
  try {
    address = (await settings.depositAddress())?.address ?? null;
    // Waiting checkouts: find payments whose hash never reached the website, and close the ones whose time ran out.
    for (const u of await onchain.findUnreported()) {
      if (!u.found) continue;
      const d = await repo.depositByRef(u.ref);
      if (d) await money.syncDeposit({ user: { id: d.userId, emailVerifiedAt: null, status: 'active' }, reauthOk: false, withdrawalLockedUntil: null }, 'onchain', u.ref);
    }
    for (const p of await onchain.confirming()) {
      const r = await onchain.verify(p.ref, null);
      if (!r.ok || r.status !== 'succeeded') continue;
      const d = await repo.depositByRef(p.ref);
      if (!d) continue;
      // The owner of the deposit, as the money service expects (same checks as the customer's own page).
      const done = await money.syncDeposit({ user: { id: d.userId, emailVerifiedAt: null, status: 'active' }, reauthOk: false, withdrawalLockedUntil: null }, 'onchain', p.ref);
      if (done === 'ok') console.log('deposit credited');
    }
  } catch (e) { console.error('deposit checker error:', (e as Error).message); }
  await new Promise((res) => setTimeout(res, 15_000));
}
