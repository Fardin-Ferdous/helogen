// Branding brief (2026-12-12): one list decides every mark; no demo, placeholder or substitute logos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement as h } from 'react';
import { ASSET_MARKS, assetMark, networkMark, SymbolIcon, CoinIcon, NetworkIcon } from '../src/index.ts';
import { COIN_CODES } from '../src/components/coin-codes.ts';

test('marks: every entry is complete, dated and has a source; logos exist and match the asset', () => {
  const seen = new Set<string>();
  for (const m of ASSET_MARKS) {
    assert.match(m.key, /^[A-Z0-9 ]{2,12}$/, m.key);
    assert.ok(m.name && m.source, m.key);
    assert.match(m.checked, /^\d{4}-\d{2}-\d{2}$/, m.key);
    assert.ok(m.text.length >= 1 && m.text.length <= 4, `${m.key} text ${m.text}`);
    if (m.logo) {
      assert.equal(m.status, 'logo', m.key);
      assert.ok(COIN_CODES.has(m.logo), `${m.key}: ${m.logo}.svg is bundled`);
      assert.notEqual(m.logo, 'generic', 'no generic stand-in');
    } else assert.notEqual(m.status, 'logo', m.key);
    for (const k of [m.key, ...(m.aliases ?? [])]) {
      const id = `${m.category === 'network' ? 'net' : 'asset'}:${k}`;
      assert.ok(!seen.has(id), `duplicate ${id}`); seen.add(id);
    }
  }
});

test('marks: no asset borrows another asset\'s logo', () => {
  // A coin's file must be its own ticker's file; networks may use their own coin's mark only.
  const own: Record<string, string> = { ETHEREUM: 'eth', 'BNB CHAIN': 'bnb', TRON: 'trx', SOLANA: 'sol', BITCOIN: 'btc', LITECOIN: 'ltc', AVALANCHE: 'avax' };
  for (const m of ASSET_MARKS.filter((x) => x.logo)) {
    if (m.category === 'network') assert.equal(m.logo, own[m.key], m.key);
    else assert.equal(m.logo, m.key.toLowerCase(), m.key);
  }
  assert.equal(assetMark('XAU')?.logo, null);
  assert.equal(assetMark('XAU')?.text, 'Au');
  assert.equal(assetMark('MATIC')?.key, 'POL');
  for (const n of ['Arbitrum', 'Arbitrum One', 'Base', 'Optimism', 'OP Mainnet', 'Polygon']) assert.equal(networkMark(n)?.logo, null, n);
});

test('marks: every traded and homepage symbol has a mark on the list', async () => {
  const traded = ['BTCUSD', 'ETHUSD', 'BNBUSD', 'SOLUSD', 'XRPUSD', 'ADAUSD', 'AVAXUSD', 'DOGEUSD', 'LTCUSD', 'EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', 'USOIL'];
  const { INSTRUMENTS } = await import('../../../apps/client-app/lib/public-catalog.ts');
  const listed = INSTRUMENTS.map((x) => x.symbol);
  assert.ok(listed.length >= 20, 'homepage catalog read');
  for (const s of [...traded, ...listed]) {
    const html = renderToStaticMarkup(h(SymbolIcon, { symbol: s }));
    const base = s.replace(/(USDT|USD|JPY|CHF|CAD)$/, '');
    assert.ok(assetMark(s) || assetMark(base) || assetMark(s.slice(0, 3)), `${s} is on the list`);
    assert.doesNotMatch(html, /paxg|generic|matic/, s);
  }
  assert.match(renderToStaticMarkup(h(SymbolIcon, { symbol: 'XAUUSD' })), /data-metal="gold"[\s\S]*\/flags\/us\.svg/);
  // Forex pairs: two round flags from the fixed list, base in front (owner 2026-12-13); metals: a coin with the element.
  const eur = renderToStaticMarkup(h(SymbolIcon, { symbol: 'EURUSD' }));
  assert.match(eur, /h-pair__base" src="\/flags\/eu\.svg"/); assert.match(eur, /h-pair__quote" src="\/flags\/us\.svg"/);
  for (const [sym, tone] of [['XAGUSD', 'silver'], ['XPTUSD', 'platinum'], ['XPDUSD', 'palladium'], ['XCUUSD', 'copper']]) assert.match(renderToStaticMarkup(h(SymbolIcon, { symbol: sym })), new RegExp(`data-metal="${tone}"`), sym);
  // Abuse: an unknown or hostile pair never builds a flag path.
  for (const bad of ['EURXYZ', 'EURUSD/../x', '__proto__', 'CONSTRUCTOR', 'EUR<b>U', 'USDUSDT']) assert.doesNotMatch(renderToStaticMarkup(h(SymbolIcon, { symbol: bad })), /\/flags\/(?!(us|eu|gb|jp|ch|ca|au|nz)\.svg")/, bad);
  for (const e of ['USOIL', 'UKOIL', 'XNGUSD']) assert.match(renderToStaticMarkup(h(SymbolIcon, { symbol: e })), /h-coin--energy/, e);
  assert.match(renderToStaticMarkup(h(SymbolIcon, { symbol: 'BTCUSD' })), /\/crypto\/btc\.svg/);
  assert.match(renderToStaticMarkup(h(NetworkIcon, { network: 'Arbitrum' })), />ARB</);
});

test('marks abuse: unknown or hostile codes get a plain letter badge, never a file', () => {
  for (const bad of ['PAXG', 'GENERIC', 'gold', '../btc', 'btc.svg', '<b>x</b>', 'BTC\u0000', '__proto__', 'constructor', 'toString']) {
    const html = renderToStaticMarkup(h(CoinIcon, { coin: bad }));
    if (/src=/.test(html)) assert.match(html, /src="\/crypto\/btc\.svg"/, bad); // only "BTC" itself survives cleaning
    assert.doesNotMatch(html, /<b>|paxg|generic|gold\.svg/, bad);
  }
  assert.equal(assetMark('__proto__'), null);
  assert.equal(assetMark('constructor'), null);
  assert.equal(networkMark('toString'), null);
});

test('marks: the floating background coins use only logos on the list', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../../apps/client-app/app/fx/coin-drift.tsx', import.meta.url), 'utf8');
  const list = /const LOGOS = \[([^\]]+)\]/.exec(src)?.[1] ?? '';
  const codes = [...list.matchAll(/'([a-z0-9]+)'/g)].map((x) => x[1]!);
  assert.ok(codes.length >= 4, 'coin-drift list read');
  const allowed = new Set(ASSET_MARKS.filter((m) => m.status === 'logo' && m.category !== 'network').map((m) => m.logo));
  for (const c of codes) assert.ok(allowed.has(c), `${c} is a listed logo`);
});
