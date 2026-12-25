// The growth engine as a background process (Phase 9), every 30 seconds:
//   link sign-ups to invite codes → look for self-referral signals (same device / payment / identity / network)
//   → block → qualify friends (fully verified + 100 USD deposited) → pay rewards whose 30-day hold is over
//   → add partner commission for clients' closed real-account trades → pay commission whose 30 days are over.
// Safe to run several at once (every change is conditional; every payment one locked ledger statement).
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHmac } from 'node:crypto';
import { resolve } from 'node:path';
import { withRetry, FieldCipher, type Query } from '../packages/identity/src/index.ts';
import { LedgerRepo } from '../packages/money/src/repo.ts';
import { KycService, KycRepo, FsBlobStore, SignatureScanner, LinkSigner, ListScreener, ManualKycVendor } from '../packages/kyc/src/index.ts';
import { GrowthRepo } from '../packages/support/src/growth-repo.ts';
import { GrowthService } from '../packages/support/src/growth.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
const { DATABASE_URL: url, SESSION_SECRET: secret, FIELD_KEYS: keys, FIELD_KEY_ID: keyId } = process.env;
if (!url || !secret || !keys) { console.error('DATABASE_URL, SESSION_SECRET and FIELD_KEYS must be set (run start-dev.cmd once).'); process.exit(1); }
const require = createRequire(new URL('../apps/client-app/package.json', import.meta.url));
const pg = require('pg') as { Pool: new (o: { connectionString: string; max: number }) => { query(s: string, p?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> } };
const pool = new pg.Pool({ connectionString: url, max: 4 });
const q: Query = withRetry(async (s, p) => (await pool.query(s, p as unknown[])).rows, { tries: 12 });

// The verification level is read through the KYC service (same rules as the websites). This process never
// reads documents, sends codes or screens names; those parts are present only because the service needs them.
const ring = Object.fromEntries(keys.split(',').map((p) => p.trim().split(':') as [string, string]));
const kyc = new KycService({
  repo: new KycRepo(q), cipher: new FieldCipher(ring, keyId ?? Object.keys(ring)[0]!),
  blobs: new FsBlobStore(process.env.KYC_STORAGE_DIR || resolve('.data/kyc')), scanner: new SignatureScanner(),
  links: new LinkSigner(secret), screener: new ListScreener(), vendor: new ManualKycVendor(),
  sms: { send: async () => { throw new Error('the growth engine sends no codes'); } },
  pepper: createHmac('sha256', secret).update('halcyon/kyc-pepper/v1').digest('hex'),
});
// Emergency switch: read-only mode pauses rewards and commission too (fail safe: unreadable = paused).
const paused = async () => {
  try { return (await q(`SELECT 1 AS x FROM kill_switches WHERE key = 'read_only_mode' AND engaged AND engaged_until > now()`, [])).length === 1; } catch { return true; }
};
const svc = new GrowthService({ repo: new GrowthRepo(q), ledger: new LedgerRepo(q), compliance: { allowance: (id) => kyc.allowance(id) }, paused });

console.log('growth engine running (invites, self-referral checks, rewards, partner commission)');
for (;;) {
  try {
    const r = await svc.runEngine();
    const busy = Object.entries(r).filter(([k, v]) => k !== 'paused' && v).map(([k, v]) => `${k} ${v}`);
    if (busy.length) console.log(busy.join(', '));
  } catch (e) { console.error('growth engine error:', (e as Error).message); }
  await new Promise((res) => setTimeout(res, 30_000));
}
