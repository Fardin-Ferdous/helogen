import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCss, contrast, tokens } from '../src/index.ts';

const hex = (name: string, theme: 'dark' | 'light') => {
  const t = tokens.color.tokens.find((x) => x.name === name);
  if (!t) throw new Error(name);
  return typeof t.value === 'string' ? t.value : t.value[theme]!;
};

test('css contains both themes and gradients', () => {
  const css = buildCss();
  assert.match(css, /:root, \[data-theme="dark"\]/);
  assert.match(css, /\[data-theme="light"\]/);
  assert.match(css, /--grad-brand: linear-gradient/);
  assert.match(css, /--font-mono:/);
  assert.match(css, /--text-body-size: 14px;/);
});

test('token names are unique', () => {
  const names = tokens.color.tokens.map((t) => t.name);
  assert.equal(new Set(names).size, names.length);
});

test('rejects injection through token values', () => {
  const evil = structuredClone(tokens);
  evil.color.tokens[0] = { name: 'ground', value: { dark: 'red; } body { display:none', light: '#fff' } };
  assert.throws(() => buildCss(evil), /Unsafe/);
});

for (const theme of ['dark', 'light'] as const) {
  test(`text contrast passes 4.5:1 in ${theme}`, () => {
    for (const surface of ['ground', 'surface-1', 'surface-2']) {
      for (const ink of ['ink', 'ink-muted']) {
        const c = contrast(hex(ink, theme), hex(surface, theme));
        assert.ok(c >= 4.5, `${ink} on ${surface} (${theme}) = ${c.toFixed(2)}`);
      }
    }
  });
}

test('white text on gradient button passes 4.5:1 at both stops', () => {
  for (const stop of ['fill-start', 'fill-end']) {
    const c = contrast('#FFFFFF', hex(stop, 'dark'));
    assert.ok(c >= 4.5, `${stop} = ${c.toFixed(2)}`);
  }
});

test('buy and sell readable on cards in both themes', () => {
  for (const theme of ['dark', 'light'] as const)
    for (const c of ['buy', 'sell', 'warning', 'info']) {
      const r = contrast(hex(c, theme), hex('surface-1', theme));
      assert.ok(r >= 4.5, `${c} on surface-1 (${theme}) = ${r.toFixed(2)}`);
    }
});

/* ---------------- Helogen Trader exchange layer ---------------- */
import { withLayer, trader, traderVivid, clientSiteTokens } from '../src/index.ts';
import { readFileSync } from 'node:fs';

const tv = withLayer(trader);
const thex = (name: string, theme: 'dark' | 'light') => {
  const t = tv.color.tokens.find((x) => x.name === name);
  if (!t) throw new Error(name);
  return typeof t.value === 'string' ? t.value : t.value[theme]!;
};

test('trader layer: exchange palette is used as given', () => {
  assert.equal(thex('ground', 'dark'), '#0C0D0F');
  assert.equal(thex('ground-2', 'dark'), '#000000');
  assert.equal(thex('surface-1', 'dark'), '#131416');
  assert.equal(thex('surface-2', 'dark'), '#1A1B1E');
  assert.equal(thex('gold', 'dark'), '#F0B90B');
  assert.equal(thex('brand', 'dark'), '#F0B90B');
  assert.equal(thex('gold-soft', 'dark'), '#F8D12F');
  assert.equal(thex('ink', 'dark'), '#FFFFFF');
  assert.equal(thex('ink-muted', 'dark'), '#8E9099');
  assert.equal(thex('line', 'dark'), '#25262C');
  assert.equal(thex('buy', 'dark'), '#0ABF7F');
  assert.equal(thex('sell', 'dark'), '#EB4747');
  assert.equal(thex('on-brand', 'dark'), '#000000');
});

test('trader layer: base tokens file is not changed (Admin CMS keeps its look)', () => {
  assert.equal(hex('ground', 'dark'), '#0A0F1C');
  assert.equal(hex('brand', 'dark'), '#6E7BFF');
});

test('trader layer: brand colours are amber gold, never cyan or blue', () => {
  for (const name of ['brand', 'brand-hover', 'accent', 'gold', 'gold-soft'])
    for (const theme of ['dark', 'light'] as const) {
      const n = parseInt(thex(name, theme).slice(1), 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      assert.ok(r >= g && g > b, `${name} (${theme}) must be gold, got ${thex(name, theme)}`);
    }
});

for (const theme of ['dark', 'light'] as const) {
  test(`trader layer: text contrast passes 4.5:1 in ${theme}`, () => {
    for (const surface of ['ground', 'ground-2', 'surface-1', 'surface-2'])
      for (const ink of ['ink', 'ink-muted', 'brand', 'buy', 'sell', 'warning', 'info']) {
        const c = contrast(thex(ink, theme), thex(surface, theme));
        assert.ok(c >= 4.5, `${ink} on ${surface} (${theme}) = ${c.toFixed(2)}`);
      }
  });
  test(`trader layer: button text passes 4.5:1 in ${theme}`, () => {
    for (const stop of ['fill-start', 'fill-end']) {
      const c = contrast(thex('on-fill', theme), thex(stop, theme));
      assert.ok(c >= 4.5, `on-fill on ${stop} = ${c.toFixed(2)}`);
    }
    const c = contrast(thex('on-brand', theme), thex('brand', theme));
    assert.ok(c >= 4.5, `on-brand on brand = ${c.toFixed(2)}`);
  });
}

test('trader layer: css has exchange values and the new tokens', () => {
  const css = buildCss(tv);
  assert.match(css, /--ground: #0C0D0F;/);
  assert.match(css, /--glass: rgba\(19,20,22,0.78\);/);
  assert.match(css, /--grad-text: linear-gradient/);
  assert.match(css, /--font-display:/);
});

test('trader layer: a layer missing a theme value is refused', () => {
  assert.throws(() => withLayer({ name: 'bad', color: { ground: { dark: '#000000' } } }), /no light value/);
});

test('trader layer: unsafe values are still refused', () => {
  assert.throws(() => buildCss(withLayer({ name: 'evil', color: { ground: { dark: 'red; } body {', light: '#fff' } } })), /Unsafe/);
});

/* ---------- Customer site: vivid colour layer (owner, 2026-12-13) ---------- */
const cv = clientSiteTokens();
const chex = (name: string, theme: 'dark' | 'light') => {
  const t = cv.color.tokens.find((x) => x.name === name);
  if (!t) throw new Error(name);
  return typeof t.value === 'string' ? t.value : t.value[theme]!;
};

test('vivid layer: black and gold stay (gold, brand and the black button text are not changed)', () => {
  for (const name of ['gold', 'brand', 'accent', 'on-brand', 'on-fill', 'ink', 'ground-2'])
    for (const theme of ['dark', 'light'] as const) assert.equal(chex(name, theme), thex(name, theme), name);
  for (const name of ['brand-hover', 'gold-soft', 'fill-start', 'fill-end'])
    for (const theme of ['dark', 'light'] as const) {
      const n = parseInt(chex(name, theme).slice(1), 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      assert.ok(r >= g && g > b, `${name} (${theme}) must be gold, got ${chex(name, theme)}`);
    }
});

test('vivid layer: only colours, and the light theme is not changed', () => {
  for (const [name, value] of Object.entries(traderVivid.color)) assert.equal(value['light'], thex(name, 'light'), name);
  assert.equal(traderVivid.type, undefined);
});

for (const theme of ['dark', 'light'] as const) {
  test(`vivid layer: text contrast passes 4.5:1 in ${theme}`, () => {
    for (const surface of ['ground', 'ground-2', 'surface-1', 'surface-2', 'card-top'])
      for (const ink of ['ink', 'ink-muted', 'brand', 'buy', 'sell', 'warning', 'info']) {
        const c = contrast(chex(ink, theme), chex(surface, theme));
        assert.ok(c >= 4.5, `${ink} on ${surface} (${theme}) = ${c.toFixed(2)}`);
      }
  });
  test(`vivid layer: button text passes 4.5:1 in ${theme}`, () => {
    for (const stop of ['fill-start', 'fill-end']) {
      const c = contrast(chex('on-fill', theme), chex(stop, theme));
      assert.ok(c >= 4.5, `on-fill on ${stop} = ${c.toFixed(2)}`);
    }
    for (const fill of ['brand', 'brand-hover']) {
      const c = contrast(chex('on-brand', theme), chex(fill, theme));
      assert.ok(c >= 4.5, `on-brand on ${fill} = ${c.toFixed(2)}`);
    }
  });
}

test('vivid layer: the customer site gets it, the staff portals do not', () => {
  const client = readFileSync(new URL('../../../apps/client-app/app/tokens.css', import.meta.url), 'utf8');
  const admin = readFileSync(new URL('../../../apps/admin-app/app/tokens.css', import.meta.url), 'utf8');
  assert.equal(client, buildCss(cv));
  assert.equal(admin, buildCss(withLayer(trader)));
  assert.match(client, new RegExp(`--ground: ${chex('ground', 'dark')};`));
  assert.match(admin, /--ground: #0C0D0F;/);
});

test('terminal layer: only new tm-* names, TradingView candle colours, readable text', async () => {
  const { terminalTheme, clientSiteTokens, withLayer, trader, traderVivid } = await import('../src/index.ts');
  const names = Object.keys(terminalTheme.color);
  assert.ok(names.length > 20);
  for (const n of names) assert.match(n, /^tm-[a-z-]+$/);
  // nothing outside the terminal changes: the site tokens without and with the layer differ only by tm-* names
  const before = withLayer(traderVivid, withLayer(trader));
  const after = clientSiteTokens();
  const strip = (f: typeof after) => f.color.tokens.filter((t) => !t.name.startsWith('tm-'));
  assert.deepEqual(strip(after), strip(before));
  assert.equal(terminalTheme.color['tm-up']!.dark, '#089981');
  assert.equal(terminalTheme.color['tm-down']!.dark, '#F23645');
  // text on the terminal background must stay readable in both themes
  for (const th of ['dark', 'light'] as const) {
    assert.ok(contrast(terminalTheme.color['tm-ink']![th]!, terminalTheme.color['tm-bg']![th]!) >= 7, th);
    assert.ok(contrast(terminalTheme.color['tm-ink-muted']![th]!, terminalTheme.color['tm-bg']![th]!) >= 4.5, th);
  }
  assert.ok(buildCss(after).includes('--tm-up:'));
});
