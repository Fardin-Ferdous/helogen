/**
 * Dynamic platform spec, security part:
 *  - staff code never reads customers' passwords, hashes, 2-step secrets or sign-in tokens;
 *  - the real trading and customer-to-customer transfer switches stay in code (developer-controlled): no staff
 *    permission, staff page or published site setting can turn them on or off;
 *  - trade history is append-only in the database and no staff code writes to it;
 *  - the new site-config pages and actions are admin-only by permission.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PERMISSIONS } from '../../staff/src/config.ts';
import { checkSettings, checkBanners, checkNav, checkDesign } from '../../content/src/index.ts';

const REPO = join(import.meta.dirname, '../../..');
const ADMIN = join(REPO, 'apps/admin-app');
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  if (n === 'node_modules' || n === '.next') return [];
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
});
const adminSrc = files(ADMIN).map((f) => ({ name: relative(ADMIN, f).replace(/\\/g, '/'), s: readFileSync(f, 'utf8') }));

test('staff code never reads customer secrets', () => {
  assert.ok(adminSrc.length > 100, `found ${adminSrc.length} files`);
  const banned = [/\bsecret_sealed\b/, /\bpassword_hash\b/, /\btoken_hash\b/, /\btradingPasswordHash\b/, /\btrading_password_hash\b/, /\btotp_factors\b/, /\bwebauthn_credentials\b/, /\bsessions\b\s+WHERE/i];
  for (const { name, s } of adminSrc) for (const b of banned) assert.doesNotMatch(s, b, `${name} touches ${b}`);
  // The customer identity repository (the only code that reads those columns) is never imported by the staff app,
  // under any name: its sign-in controls get the narrow store (status and counts only) instead.
  for (const { name, s } of adminSrc) assert.doesNotMatch(s, /PgIdentityRepo|identity\/src\/repo|\b(PgRepo|MemoryRepo|IdentityRepo|IdentityService)\b/, name);
  const services = adminSrc.find((f) => f.name === 'lib/services.ts')!;
  assert.match(services.s, /new CustomerSecurity\(new PgCustomerSecurityStore\(/);
});

test('real trading and client-to-client transfers stay developer-controlled', () => {
  const words = /trading\.real|transfer\.to_other_clients|real_trading|p2p/i;
  for (const p of Object.keys(PERMISSIONS)) assert.doesNotMatch(p, words, `permission ${p}`);
  for (const { name, s } of adminSrc) {
    assert.doesNotMatch(s, /['"]trading\.real['"]|['"]transfer\.to_other_clients['"]/, `${name} names a developer switch`);
    assert.doesNotMatch(s, /flags\.(set|enable|disable|override)\(/, `${name} changes a feature flag`);
  }
  // Published configs keep only their fixed fields: the design refuses unknown fields, and the other checks rebuild
  // the config from their own whitelist, so a smuggled switch never reaches what is stored or read.
  const smuggled = [{ tradingReal: true }, { 'trading.real': true }, { transfers: { toOtherClients: true } }, { flags: { 'trading.real': false } }];
  const clean = (r: { ok: boolean; config?: unknown }) => { if (r.ok) assert.doesNotMatch(JSON.stringify(r.config), /trading|transfer|flags/i); };
  for (const raw of smuggled) {
    assert.equal(checkDesign(raw).ok, false, JSON.stringify(raw));
    clean(checkSettings(raw) as { ok: boolean; config?: unknown });
    clean(checkBanners({ ...raw, items: [] }) as { ok: boolean; config?: unknown });
    clean(checkNav({ ...raw, groups: [] }, { groups: [], items: [], locked: [], roles: [], labels: false }) as { ok: boolean; config?: unknown });
  }
});

test('trade history is append-only and staff never write to it', () => {
  const mig = readFileSync(join(REPO, 'db/migrations/0006_insight.sql'), 'utf8');
  assert.match(mig, /CREATE TRIGGER trade_deals_append_only BEFORE UPDATE OR DELETE ON trade_deals/);
  assert.match(mig, /CREATE TRIGGER trade_deals_no_truncate BEFORE TRUNCATE ON trade_deals/);
  for (const { name, s } of adminSrc) assert.doesNotMatch(s, /(UPDATE|DELETE FROM|INSERT INTO|TRUNCATE)\s+trade_deals/i, name);
});

test('site look, menus, settings and announcements are admin-only; history is admin and compliance', () => {
  const holders = (p: string) => [...(PERMISSIONS as Record<string, readonly string[]>)[p]!].sort();
  for (const p of ['design.edit', 'design.publish', 'navigation.manage', 'settings.manage', 'banners.manage']) {
    assert.ok(p in PERMISSIONS, p);
    assert.deepEqual(holders(p), ['admin'], p);
  }
  assert.deepEqual(holders('config.history'), ['admin', 'compliance']);
  const actions = adminSrc.find((f) => f.name === 'app/site-config-actions.ts')!;
  assert.ok(actions);
  for (const part of actions.s.split(/\nexport async function /).slice(1)) {
    const name = part.split('(')[0]!, body = part.split('\nexport ')[0]!;
    assert.match(body, /requireStaff\(|currentStaff\(/, name);
    if (name !== 'siteStampAction') assert.match(body, /audit|requireStaff\(/, name);
  }
});
