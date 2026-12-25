import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement as h } from 'react';
import { coinCode, baseOf, networkCode, CoinIcon, SymbolIcon, NetworkIcon, CoinOnNetwork } from '../src/index.ts';

test('coin: known coins map to a local logo', () => {
  assert.equal(coinCode('BTC'), 'btc');
  assert.equal(coinCode('usdt'), 'usdt');
  assert.equal(coinCode('XAU'), null, 'gold is never shown with the PAX Gold token logo');
  assert.equal(coinCode('MATIC'), null, 'the MATIC-era file is not shown for POL');
  assert.equal(coinCode('NOPECOIN'), null);
});

test('coin: market symbols give their base coin', () => {
  assert.equal(baseOf('BTCUSD'), 'BTC');
  assert.equal(baseOf('ETHUSDT'), 'ETH');
  assert.equal(baseOf('DOGEUSD'), 'DOGE');
  assert.equal(baseOf('EURUSD'), 'EUR');
  assert.equal(baseOf('USD'), 'USD');
  assert.equal(baseOf('BNBUSD'), 'BNB');
  assert.equal(baseOf('USDJPY'), 'USD');
});

test('coin: networks map to their chain logo', () => {
  assert.equal(networkCode('TRC20'), 'trx');
  assert.equal(networkCode('ERC20'), 'eth');
  assert.equal(networkCode('BNB Chain'), 'bnb');
  assert.equal(networkCode('bep-20'), 'bnb');
  assert.equal(networkCode('Polygon'), null);
  assert.equal(networkCode('Arbitrum'), null, 'no Ether stand-in for networks without their own file');
  assert.equal(networkCode('Base'), null);
  assert.equal(networkCode('Optimism'), null);
  assert.equal(networkCode('Unknownnet'), null);
});

test('coin abuse: hostile names never become a file path', () => {
  for (const bad of ['../../etc/passwd', 'btc.svg?x', '"><script>alert(1)</script>', 'javascript:alert(1)', 'BTC/../../x', '\u0000btc', 'a'.repeat(5000)]) {
    const html = renderToStaticMarkup(h(CoinIcon, { coin: bad }));
    const src = /src="([^"]*)"/.exec(html)?.[1];
    if (src) assert.match(src, /^\/crypto\/[a-z0-9]+\.svg$/, `${bad} → ${src}`);
    assert.doesNotMatch(html, /<script/);
    assert.ok(html.length < 400, 'output stays small');
  }
});

test('coin: unknown coin shows a neutral badge with its letters, logos are decorative', () => {
  const blank = renderToStaticMarkup(h(CoinIcon, { coin: 'zzq' }));
  assert.match(blank, /h-coin--blank/);
  assert.match(blank, />ZZQ</);
  const logo = renderToStaticMarkup(h(SymbolIcon, { symbol: 'BTCUSD' }));
  assert.match(logo, /src="\/crypto\/btc.svg"/);
  assert.match(logo, /alt=""/);
  assert.match(logo, /aria-hidden="true"/);
  assert.match(renderToStaticMarkup(h(NetworkIcon, { network: 'TRC20' })), /\/crypto\/trx.svg/);
  const both = renderToStaticMarkup(h(CoinOnNetwork, { coin: 'USDT', network: 'TRC20' }));
  assert.match(both, /usdt.svg/); assert.match(both, /trx.svg/);
});

test('coin: every listed code has its bundled file, and the files are plain SVG', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { COIN_CODES } = await import('../src/components/coin-codes.ts');
  const dir = new URL('../../../apps/client-app/public/crypto/', import.meta.url);
  const files = new Set(readdirSync(dir).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)));
  for (const c of COIN_CODES) assert.ok(files.has(c), `missing ${c}.svg`);
  for (const f of files) {
    const svg = readFileSync(new URL(`${f}.svg`, dir), 'utf8');
    assert.doesNotMatch(svg, /<script|\son[a-z]+\s*=|<foreignObject|javascript:|<!ENTITY|<image/i, f);
    for (const m of svg.matchAll(/href="([^"]*)"/g)) assert.match(m[1]!, /^#/, `${f} links outside itself`);
  }
});
