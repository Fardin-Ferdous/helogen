/**
 * Turns the Helogen design-system tokens into CSS custom properties.
 * Source of truth: src/tokens.json (copied from the Helogen Design System artifact).
 * Output: :root (dark, default) + [data-theme="light"] + gradient variables.
 */
import tokensJson from './tokens.json' with { type: 'json' };

type ThemeValue = string | Record<string, string>;
interface Token { name: string; value: ThemeValue; usage?: string }
interface Family { tokens: Token[] }
interface TokenFile {
  name: string;
  color: { themes: { id: string; name: string }[]; tokens: Token[] };
  type: {
    families: Record<string, string>;
    groups: { name: string; family: string; styles: { name: string; fontSize: string; lineHeight: string; fontWeight: number }[] }[];
  };
  [family: string]: unknown;
}

export const tokens = tokensJson as unknown as TokenFile;

const NAME_RE = /^[a-z][a-z0-9-]*$/;
const UNSAFE_VALUE = /[;{}<>]|url\(|expression\(|@import/i;

function safe(name: string, value: string): string {
  if (!NAME_RE.test(name)) throw new Error(`Bad token name: ${name}`);
  if (UNSAFE_VALUE.test(value)) throw new Error(`Unsafe token value for ${name}`);
  return `  --${name}: ${value};`;
}

export function buildCss(t: TokenFile = tokens): string {
  const themes = t.color.themes.map((x) => x.id);
  const [primary, ...others] = themes;
  if (!primary) throw new Error('No themes');
  const valueFor = (tok: Token, theme: string) =>
    typeof tok.value === 'string' ? tok.value : (tok.value[theme] ?? tok.value[primary]!);

  const root: string[] = [];
  for (const tok of t.color.tokens) root.push(safe(tok.name, valueFor(tok, primary)));
  for (const fam of ['spacing', 'radius', 'shadow', 'gradient'] as const) {
    const f = t[fam] as Family | undefined;
    for (const tok of f?.tokens ?? []) root.push(safe(tok.name, String(tok.value)));
  }
  for (const [k, v] of Object.entries(t.type.families)) root.push(safe(`font-${k}`, v));
  for (const g of t.type.groups)
    for (const s of g.styles) {
      root.push(safe(`text-${s.name}-size`, s.fontSize));
      root.push(safe(`text-${s.name}-line`, s.lineHeight));
      root.push(safe(`text-${s.name}-weight`, String(s.fontWeight)));
    }

  // Gradients reference colour variables, so they are re-declared in every theme block:
  // a custom property is resolved where it is declared, so without this a light-theme
  // subtree would inherit gradients already computed with dark colours.
  const gradients = ((t['gradient'] as Family | undefined)?.tokens ?? []).map((tok) => safe(tok.name, String(tok.value)));
  const blocks = [`/* Generated from tokens.json — do not edit by hand */\n:root, [data-theme="${primary}"] {\n${root.join('\n')}\n  color-scheme: dark;\n}`];
  for (const theme of others) {
    const lines = t.color.tokens
      .filter((tok) => typeof tok.value !== 'string' && tok.value[theme] !== undefined)
      .map((tok) => safe(tok.name, valueFor(tok, theme)));
    lines.push(...gradients);
    blocks.push(`[data-theme="${theme}"] {\n${lines.join('\n')}\n  color-scheme: ${theme === 'light' ? 'light' : 'dark'};\n}`);
  }
  return blocks.join('\n\n') + '\n';
}

/** WCAG relative luminance contrast for two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!m) throw new Error(`Not a hex colour: ${hex}`);
    const n = parseInt(m[1]!, 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/* ------------------------------------------------------------------ */
/* Site colour layers (e.g. the violet Helogen Trader look)             */
/* ------------------------------------------------------------------ */
import traderJson from './trader.json' with { type: 'json' };
import traderVividJson from './trader-vivid.json' with { type: 'json' };
import terminalJson from './terminal.json' with { type: 'json' };

export interface ThemeLayer {
  name: string;
  /** token name → value per theme. Existing tokens are replaced, new names are added. */
  color: Record<string, Record<string, string>>;
  gradient?: { name: string; value: string; usage?: string }[];
  type?: { families?: Record<string, string> };
}

export const trader = traderJson as unknown as ThemeLayer;

/** Customer site only (owner, 2026-12-13): richer colours on top of the trader layer. Staff portals keep `trader` alone. */
export const traderVivid = traderVividJson as unknown as ThemeLayer;

/** Helogen web terminal colours (owner, 2026-12-13): new tm-* names only, so nothing else on the site changes. */
export const terminalTheme = terminalJson as unknown as ThemeLayer;

/** The customer site's tokens: base + trader + vivid + terminal. */
export function clientSiteTokens(base?: TokenFile): TokenFile {
  return withLayer(terminalTheme, withLayer(traderVivid, withLayer(trader, base)));
}

/** Returns a copy of the base tokens with a site layer on top. The base file is never changed. */
export function withLayer(layer: ThemeLayer, base: TokenFile = tokens): TokenFile {
  const out = structuredClone(base);
  const themes = out.color.themes.map((x) => x.id);
  for (const [name, value] of Object.entries(layer.color)) {
    for (const th of themes) if (!value[th]) throw new Error(`Layer ${layer.name}: ${name} has no ${th} value`);
    const existing = out.color.tokens.find((t) => t.name === name);
    if (existing) existing.value = { ...value };
    else out.color.tokens.push({ name, value: { ...value } });
  }
  const grad = (out['gradient'] as Family | undefined) ?? { tokens: [] };
  for (const g of layer.gradient ?? []) {
    const existing = grad.tokens.find((t) => t.name === g.name);
    if (existing) existing.value = g.value;
    else grad.tokens.push({ name: g.name, value: g.value, usage: g.usage });
  }
  out['gradient'] = grad;
  if (layer.type?.families) out.type.families = { ...out.type.families, ...layer.type.families };
  return out;
}
