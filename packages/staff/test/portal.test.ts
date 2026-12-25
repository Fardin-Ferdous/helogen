/** Separate staff portals: addresses, host matching (only ever narrows), and acting with one role per portal. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { portalOrigins, portalForHost, onPortal } from '../src/portal.ts';
import { can } from '../src/index.ts';
import type { Staff } from '../src/repo.ts';

const person = (roles: Staff['roles']): Staff => ({ id: 'x', email: 'a@helogen.local', name: 'A', roles, status: 'active', createdAt: new Date(0) });

test('development: every role on a sub-address of the admin origin; production: none unless set', () => {
  assert.deepEqual(portalOrigins('http://localhost:3100', undefined, false), {
    support: 'http://support.localhost:3100', compliance: 'http://compliance.localhost:3100', finance: 'http://finance.localhost:3100', admin: 'http://admin.localhost:3100',
  });
  assert.deepEqual(portalOrigins('https://ops.example.com', undefined, true), {});
  assert.deepEqual(portalOrigins('https://ops.example.com', 'finance=https://finance.example.com, support=https://help.example.com', true),
    { finance: 'https://finance.example.com', support: 'https://help.example.com' });
});

test('ADMIN_PORTALS: bad values are refused at boot', () => {
  for (const bad of ['boss=https://a.example.com', 'finance', 'finance=https://a.example.com/path', 'finance=https://u:p@a.example.com',
    'finance=https://ops.example.com', 'finance=https://a.example.com,support=https://a.example.com', 'finance=not a url']) {
    assert.throws(() => portalOrigins('https://ops.example.com', bad, true), Error, bad);
  }
  assert.throws(() => portalOrigins('https://ops.example.com', 'finance=http://a.example.com', true), /https/);
});

test('host matching: exact host and port only; the main or an unknown host narrows nothing', () => {
  const o = portalOrigins('http://localhost:3100', undefined, false);
  assert.equal(portalForHost('finance.localhost:3100', o), 'finance');
  assert.equal(portalForHost('FINANCE.localhost:3100', o), 'finance');
  assert.equal(portalForHost('localhost:3100', o), null);
  for (const h of ['finance.localhost', 'finance.localhost:3101', 'finance.localhost.evil.io:3100', 'xfinance.localhost:3100', '', null, undefined]) assert.equal(portalForHost(h, o), null, String(h));
});

test('on a portal a person acts with that role only, and without it not at all', () => {
  const both = person(['finance', 'compliance']);
  assert.equal(onPortal(both, null), both, 'main address: unchanged');
  const fin = onPortal(both, 'finance')!;
  assert.deepEqual(fin.roles, ['finance']);
  assert.ok(can(fin, 'withdrawals.approve'));
  assert.ok(!can(fin, 'kyc.documents'), 'compliance pages are not on the finance portal');
  assert.deepEqual(onPortal(both, 'compliance')!.roles, ['compliance']);
  assert.equal(onPortal(both, 'admin'), null);
  assert.equal(onPortal(person(['support']), 'finance'), null);
  assert.deepEqual(both.roles, ['finance', 'compliance'], 'the original is not changed');
});

test('several hosts: any portal named narrows; two different portals block; the main address alone does not', async () => {
  const { portalForHosts } = await import('../src/portal.ts');
  const o = portalOrigins('http://localhost:3100', undefined, false);
  assert.equal(portalForHosts(['localhost:3100', 'finance.localhost:3100'], o), 'finance', 'render after a sign-in redirect');
  assert.equal(portalForHosts(['finance.localhost:3100', 'localhost:3100'], o), 'finance', 'a forged forwarded host cannot widen');
  assert.equal(portalForHosts(['finance.localhost:3100', 'support.localhost:3100'], o), 'none');
  assert.equal(portalForHosts(['localhost:3100', 'localhost:3100, support.localhost:3100'], o), 'support');
  assert.equal(portalForHosts(['localhost:3100', null], o), null);
  assert.equal(onPortal(person(['finance', 'support']), 'none'), null);
});
