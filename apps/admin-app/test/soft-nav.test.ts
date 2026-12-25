import { test } from 'node:test';
import assert from 'node:assert/strict';
import { softNavTarget, type ClickInfo } from '../lib/soft-nav.ts';

const O = 'http://admin.localhost:3100';
const click = (href: string | null, over: Partial<ClickInfo> = {}): ClickInfo =>
  ({ button: 0, meta: false, ctrl: false, shift: false, alt: false, defaultPrevented: false, href, target: null, download: false, reload: false, ...over });

test('soft nav: a plain click on another portal page opens it in the app', () => {
  assert.equal(softNavTarget(click('/withdrawals'), O, `${O}/`), '/withdrawals');
  assert.equal(softNavTarget(click('/customers?q=ann'), O, `${O}/`), '/customers?q=ann');
  assert.equal(softNavTarget(click(`${O}/approvals`), O, `${O}/staff`), '/approvals');
  assert.equal(softNavTarget(click('/'), O, `${O}/staff`), '/');
});

test('soft nav: new tab, other buttons and modifier keys keep the browser default', () => {
  for (const over of [{ button: 1 }, { button: 2 }, { meta: true }, { ctrl: true }, { shift: true }, { alt: true }, { defaultPrevented: true }, { target: '_blank' }, { download: true }, { reload: true }])
    assert.equal(softNavTarget(click('/withdrawals', over), O, `${O}/`), null, JSON.stringify(over));
});

test('soft nav: other sites, other portals and odd schemes are never routed in the app', () => {
  for (const href of ['https://evil.example/x', '//evil.example/x', 'http://finance.localhost:3100/withdrawals', 'javascript:alert(1)', 'mailto:a@b.c', 'data:text/html,x', null, ''])
    assert.equal(softNavTarget(click(href), O, `${O}/`), null, String(href));
});

test('soft nav: API addresses, sign-in pages and same-page anchors load normally', () => {
  for (const href of ['/api/exports/1/download', '/api', '/login', '/login/key', '/logout', '/_next/static/x.js'])
    assert.equal(softNavTarget(click(href), O, `${O}/`), null, href);
  assert.equal(softNavTarget(click('#main'), O, `${O}/withdrawals`), null);
  assert.equal(softNavTarget(click('/staff#list'), O, `${O}/withdrawals`), '/staff#list');
});
