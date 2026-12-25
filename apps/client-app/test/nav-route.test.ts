import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFor } from '../lib/nav-route.ts';

const here = { href: 'https://app.helogen.test/deposit?x=1', origin: 'https://app.helogen.test', pathname: '/deposit', search: '?x=1' };
const go = (href: string | null, extra: object = {}) => routeFor({ href, ...extra }, here);

test('plain links to our own pages go through the router', () => {
  assert.equal(go('/accounts'), '/accounts');
  assert.equal(go('/history?page=2#top'), '/history?page=2#top');
  assert.equal(go('https://app.helogen.test/wallet'), '/wallet');
  assert.equal(go('withdraw'), '/withdraw');
  assert.equal(go('/deposit', { target: '_self' }), '/deposit');
});

test('other sites and odd schemes are left to the browser', () => {
  for (const h of ['https://evil.example/accounts', '//evil.example/x', 'http://app.helogen.test/accounts', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'data:text/html,hi', 'vbscript:x', 'blob:https://app.helogen.test/1', 'mailto:a@b.c', 'tel:123', 'https://user:pw@app.helogen.test/x']) {
    assert.equal(go(h), null, h);
  }
});

test('API routes, files, downloads, new tabs and marked links do a normal load', () => {
  assert.equal(go('/api/auth/logout'), null);
  assert.equal(go('/api'), null);
  assert.equal(go('/statements/2026-01.pdf'), null);
  assert.equal(go('/accounts', { target: '_blank' }), null);
  assert.equal(go('/accounts', { download: true }), null);
  assert.equal(go('/accounts', { reload: true }), null);
});

test('empty, hash-only and same-page hash links are left alone', () => {
  assert.equal(go(null), null);
  assert.equal(go(''), null);
  assert.equal(go('#main'), null);
  assert.equal(go('/deposit?x=1#form'), null);
  assert.equal(go('/deposit#form'), '/deposit#form');
});
