/**
 * Design Studio settings: the fixed list of design values staff may change, their limits, and the CSS they become.
 *
 * Safety: staff never write CSS. They pick values for named settings; each value must match a strict pattern
 * (a colour, a size in a range, one of a few choices) and is checked again when the CSS is made, so nothing a staff
 * member types can break out of a CSS declaration, load a file or run code. Settings left empty keep the shipped
 * look, and an empty design gives no CSS at all: the site looks exactly as it does today.
 * Developer-controlled: the components, the CSS files and which settings exist. Staff-controlled: the values.
 */
import { tokens as baseTokens, clientSiteTokens } from '@helogen/design-tokens';

export type DesignScope = 'client' | 'admin';
export type FieldType = 'color' | 'px' | 'em' | 'weight' | 'choice';
export interface DesignField {
  id: string;
  group: 'brand' | 'background' | 'surface' | 'text' | 'border' | 'status' | 'chrome' | 'inputs' | 'type' | 'layout' | 'motion';
  label: string;
  type: FieldType;
  /** The CSS custom property it sets (choice fields that set an attribute have none). */
  cssVar?: string;
  min?: number;
  max?: number;
  choices?: readonly { value: string; label: string }[];
  /** The shipped value, shown in the editor. null = the shipped look uses a mix of other colours here. */
  shipped: string | null;
}

// The shipped colours: the customer site's generated tokens.css (base tokens + trader + vivid layers), dark theme.
const shippedTokens = clientSiteTokens(baseTokens);
function shippedColor(name: string): string {
  const t = shippedTokens.color.tokens.find((x) => x.name === name);
  if (!t) throw new Error(`No colour token ${name}`);
  return typeof t.value === 'string' ? t.value : (t.value['dark'] ?? Object.values(t.value)[0]!);
}
const textToken = (style: string, part: 'fontSize' | 'lineHeight' | 'fontWeight') => {
  for (const g of shippedTokens.type.groups) for (const s of g.styles) if (s.name === style) return String(s[part]);
  throw new Error(`No text style ${style}`);
};

const color = (id: string, group: DesignField['group'], label: string, opts: { shipped?: string | null } = {}): DesignField =>
  ({ id, group, label, type: 'color', cssVar: id, shipped: opts.shipped === undefined ? shippedColor(id) : opts.shipped });
const px = (id: string, group: DesignField['group'], label: string, min: number, max: number, shipped: string | null, cssVar = id): DesignField =>
  ({ id, group, label, type: 'px', cssVar, min, max, shipped });

export const FONT_CHOICES = {
  body: [
    { value: 'geist', label: 'Geist (shipped)' },
    { value: 'system', label: 'System font' },
  ],
  heading: [
    { value: 'geist', label: 'Geist (shipped)' },
    { value: 'serif', label: 'Instrument Serif' },
    { value: 'system', label: 'System font' },
  ],
} as const;
const FONT_STACK: Record<string, string> = {
  geist: 'var(--font-body), "Inter", system-ui, -apple-system, "Segoe UI", "Noto Sans Bengali", sans-serif',
  serif: 'var(--font-serif-face), Georgia, "Times New Roman", serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans Bengali", sans-serif',
};

export const DESIGN_FIELDS: readonly DesignField[] = [
  color('brand', 'brand', 'Primary colour'),
  color('brand-hover', 'brand', 'Primary colour on hover'),
  color('on-brand', 'brand', 'Text on primary colour'),
  color('gold-soft', 'brand', 'Secondary colour'),
  color('accent', 'brand', 'Accent colour'),
  color('fill-start', 'brand', 'Main button fill (start)'),
  color('fill-end', 'brand', 'Main button fill (end)'),
  color('on-fill', 'brand', 'Main button text'),
  color('ground', 'background', 'Page background'),
  color('ground-2', 'background', 'Deep background'),
  color('surface-1', 'surface', 'Surface 1 (panels)'),
  color('surface-2', 'surface', 'Surface 2 (raised)'),
  color('surface-3', 'surface', 'Surface 3 (selected)'),
  color('card-top', 'surface', 'Card top'),
  color('card-bottom', 'surface', 'Card bottom'),
  color('ink', 'text', 'Main text'),
  color('ink-muted', 'text', 'Secondary text'),
  color('ink-faint', 'text', 'Faint text'),
  color('line', 'border', 'Borders'),
  color('line-strong', 'border', 'Strong borders'),
  color('buy', 'status', 'Buy / profit'),
  color('sell', 'status', 'Sell / loss'),
  color('warning', 'status', 'Warning'),
  color('info', 'status', 'Information'),
  color('glass', 'chrome', 'Header glass'),
  color('glass-line', 'chrome', 'Header glass border'),
  color('sidebar-bg', 'chrome', 'Sidebar background', { shipped: null }),
  color('topbar-bg', 'chrome', 'Top bar background', { shipped: null }),
  color('input-bg', 'inputs', 'Input background', { shipped: null }),
  color('input-line', 'inputs', 'Input border', { shipped: null }),
  color('table-head-bg', 'inputs', 'Table header background', { shipped: null }),
  color('table-hover', 'inputs', 'Table row on hover', { shipped: null }),
  { id: 'font-body', group: 'type', label: 'Body font', type: 'choice', cssVar: 'font-sans', choices: FONT_CHOICES.body, shipped: 'geist' },
  { id: 'font-heading', group: 'type', label: 'Heading font', type: 'choice', cssVar: 'font-display', choices: FONT_CHOICES.heading, shipped: 'geist' },
  px('text-body-size', 'type', 'Body text size', 12, 18, textToken('body', 'fontSize')),
  px('text-body-line', 'type', 'Body line height', 16, 30, textToken('body', 'lineHeight')),
  px('text-h1-size', 'type', 'Heading 1 size', 20, 40, textToken('h1', 'fontSize')),
  px('text-h1-line', 'type', 'Heading 1 line height', 24, 48, textToken('h1', 'lineHeight')),
  px('text-h2-size', 'type', 'Heading 2 size', 16, 32, textToken('h2', 'fontSize')),
  px('text-h3-size', 'type', 'Heading 3 size', 13, 24, textToken('h3', 'fontSize')),
  px('page-title-size', 'type', 'Page title size (largest)', 24, 56, '40px'),
  { id: 'heading-weight', group: 'type', label: 'Page title weight', type: 'weight', cssVar: 'heading-weight', min: 400, max: 800, shipped: '700' },
  { id: 'page-title-tracking', group: 'type', label: 'Page title letter spacing', type: 'em', cssVar: 'page-title-tracking', min: -0.05, max: 0.1, shipped: '-0.02em' },
  px('nav-width', 'layout', 'Sidebar width', 200, 320, '248px', 'layout-nav-w'),
  px('page-width', 'layout', 'Content width', 960, 1600, '1200px', 'layout-page-w'),
  px('topbar-height', 'layout', 'Top bar height', 48, 88, '64px', 'layout-topbar-h'),
  px('card-padding', 'layout', 'Card spacing (inside)', 12, 40, '24px', 'layout-card-pad'),
  px('section-gap', 'layout', 'Section spacing', 8, 48, '24px', 'layout-gap'),
  px('radius-sm', 'layout', 'Corner radius (small)', 0, 16, '6px'),
  px('radius-md', 'layout', 'Corner radius (medium)', 0, 24, '10px'),
  px('radius-lg', 'layout', 'Corner radius (large)', 0, 32, '14px'),
  { id: 'motion', group: 'motion', label: 'Animation', type: 'choice', choices: [
    { value: 'full', label: 'Full (shipped)' }, { value: 'reduced', label: 'Reduced (no background motion)' }, { value: 'off', label: 'Off' }], shipped: 'full' },
  { id: 'speed', group: 'motion', label: 'Transition speed', type: 'choice', choices: [
    { value: 'normal', label: 'Normal (shipped)' }, { value: 'fast', label: 'Fast' }, { value: 'slow', label: 'Slow' }], shipped: 'normal' },
  { id: 'hover', group: 'motion', label: 'Hover effects', type: 'choice', choices: [
    { value: 'on', label: 'On (shipped)' }, { value: 'off', label: 'Off' }], shipped: 'on' },
];
export const DESIGN_GROUPS: Record<DesignField['group'], string> = {
  brand: 'Brand and buttons', background: 'Backgrounds', surface: 'Surfaces and cards', text: 'Text', border: 'Borders',
  status: 'Status colours', chrome: 'Sidebar and header', inputs: 'Inputs and tables', type: 'Typography', layout: 'Layout', motion: 'Animation',
};
const FIELD = new Map(DESIGN_FIELDS.map((f) => [f.id, f]));

/** Saved design: only the settings that differ from the shipped look. */
export interface DesignConfig { values: Record<string, string> }
export const EMPTY_DESIGN: DesignConfig = { values: {} };

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/;
const RGBA = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d{1,3}))?\s*\)$/;

/** One value, checked and written the one way the CSS uses it; null = not allowed. */
export function cleanValue(field: DesignField, raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const v = String(raw).trim().toLowerCase();
  if (v.length > 40) return null;
  switch (field.type) {
    case 'color': {
      if (HEX.test(v)) return v;
      const m = RGBA.exec(v);
      if (!m || [m[1], m[2], m[3]].some((c) => Number(c) > 255)) return null;
      return `rgba(${Number(m[1])},${Number(m[2])},${Number(m[3])},${m[4] === undefined ? 1 : Number(m[4])})`;
    }
    case 'px': {
      const m = /^(\d{1,4})(?:px)?$/.exec(v);
      const n = m ? Number(m[1]) : NaN;
      return Number.isInteger(n) && n >= field.min! && n <= field.max! ? `${n}px` : null;
    }
    case 'em': {
      const m = /^(-?(?:0|0?\.\d{1,3}))(?:em)?$/.exec(v);
      const n = m ? Number(m[1]) : NaN;
      return Number.isFinite(n) && n >= field.min! && n <= field.max! ? `${n === 0 ? 0 : n}em` : null;
    }
    case 'weight': {
      const n = Number(v);
      return Number.isInteger(n) && n % 100 === 0 && n >= field.min! && n <= field.max! ? String(n) : null;
    }
    case 'choice':
      return field.choices!.some((c) => c.value === v) ? v : null;
  }
}

export type DesignCheck = { ok: true; config: DesignConfig } | { ok: false; errors: Record<string, string> };

/** Checks a whole design. Unknown settings, bad values and too many settings are refused, never skipped. */
export function checkDesign(raw: unknown): DesignCheck {
  const values = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as { values?: unknown }).values : undefined;
  if (!values || typeof values !== 'object' || Array.isArray(values)) return { ok: false, errors: { form: 'The design is not in the expected form.' } };
  const entries = Object.entries(values as Record<string, unknown>);
  if (entries.length > DESIGN_FIELDS.length) return { ok: false, errors: { form: 'Too many settings.' } };
  const out: Record<string, string> = Object.create(null), errors: Record<string, string> = Object.create(null);
  for (const [id, v] of entries) {
    const f = FIELD.get(id);
    if (!f) { errors[id] = 'This setting does not exist.'; continue; }
    if (v === '' || v === null) continue; // empty = keep the shipped look
    const c = cleanValue(f, v);
    if (c === null) { errors[id] = hint(f); continue; }
    if (c !== f.shipped?.toLowerCase()) out[id] = c; // same as shipped: nothing to store
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, config: { values: Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b))) } };
}
export function hint(f: DesignField): string {
  switch (f.type) {
    case 'color': return 'Use a colour like #F0B90B or rgba(0,0,0,0.5).';
    case 'px': return `Use a whole number from ${f.min} to ${f.max} (pixels).`;
    case 'em': return `Use a number from ${f.min} to ${f.max} (em).`;
    case 'weight': return `Use ${f.min} to ${f.max} in steps of 100.`;
    case 'choice': return 'Choose one of the options.';
  }
}

const SPEED: Record<string, [string, string, string]> = { fast: ['100ms', '180ms', '360ms'], slow: ['240ms', '420ms', '900ms'] };

/** The checked custom properties ([name, value]) and the html attributes for motion. Also used by the live preview. */
export function designVars(cfg: DesignConfig | null | undefined): { vars: [string, string][]; attrs: { motion: 'full' | 'reduced' | 'off'; hover: 'on' | 'off' } } {
  const attrs = { motion: 'full' as 'full' | 'reduced' | 'off', hover: 'on' as 'on' | 'off' };
  const vars: [string, string][] = [];
  for (const [id, raw] of Object.entries(cfg?.values ?? {})) {
    const f = FIELD.get(id);
    const v = f ? cleanValue(f, raw) : null; // checked again here: a bad stored value is dropped, never printed
    if (!f || v === null) continue;
    if (id === 'motion') { attrs.motion = v as typeof attrs.motion; continue; }
    if (id === 'hover') { attrs.hover = v as typeof attrs.hover; continue; }
    if (id === 'speed') { const sp = SPEED[v]; if (sp) vars.push(['--t-fast', sp[0]], ['--t-med', sp[1]], ['--t-slow', sp[2]]); continue; }
    if (f.type === 'choice') { vars.push([`--${f.cssVar}`, FONT_STACK[v]!]); continue; }
    if (id === 'page-title-size') { vars.push([`--${f.cssVar}`, `clamp(${Math.round(parseInt(v) * 0.75)}px, 3.2vw, ${v})`]); continue; }
    vars.push([`--${f.cssVar}`, v]);
  }
  return { vars, attrs };
}

/** What the page needs: CSS custom properties (no selectors from staff) and the html attributes for motion. */
export function designOutput(cfg: DesignConfig | null | undefined): { css: string; attrs: { motion: 'full' | 'reduced' | 'off'; hover: 'on' | 'off' } } {
  const { vars, attrs } = designVars(cfg);
  // Set on the page root AND on every themed element under it (UIProvider re-declares the tokens on its own
  // [data-theme] element), with a selector that outranks the token and trader-layer rules, so a saved value always wins.
  return { css: vars.length ? `:root[data-brand], :root[data-brand] [data-theme]{${vars.map(([k, v]) => `${k}:${v}`).join(';')}}` : '', attrs };
}

/** Shipped presets (design values only). "Dark Professional" is the shipped look itself. */
export const SHIPPED_PRESETS: readonly { id: string; name: string; config: DesignConfig }[] = [
  { id: 'shipped:dark-professional', name: 'Dark Professional (shipped look)', config: EMPTY_DESIGN },
  { id: 'shipped:premium-trading', name: 'Premium Trading', config: { values: {
    'brand': '#e0b45a', 'brand-hover': '#f0c978', 'gold-soft': '#f0c978', 'accent': '#e0b45a', 'fill-start': '#e0b45a', 'fill-end': '#c8963a',
    'ground': '#08090b', 'surface-1': '#101114', 'card-top': '#14151a', 'card-bottom': '#0f1013', 'radius-lg': '20px', 'heading-weight': '600' } } },
  // Owner 2026-12-14: the trader dashboard's slate-and-green look as Design Studio values, so staff can start from it.
  { id: 'shipped:slate-green', name: 'Slate Green (trader dashboard)', config: { values: {
    'brand': '#4caf7d', 'brand-hover': '#5cc08d', 'on-brand': '#ffffff', 'gold-soft': '#5cc08d', 'accent': '#4caf7d', 'fill-start': '#4caf7d', 'fill-end': '#43a372', 'on-fill': '#ffffff',
    'ground': '#232a35', 'ground-2': '#1e242e', 'surface-1': '#29323e', 'surface-2': '#313b48', 'surface-3': '#374352', 'card-top': '#29323e', 'card-bottom': '#29323e',
    'ink': '#ffffff', 'ink-muted': '#9aa5b1', 'ink-faint': '#6d7886', 'line': '#353f4b', 'line-strong': '#45505e',
    'buy': '#16c784', 'sell': '#ea3943', 'warning': '#f0b90b', 'info': '#3b82f6', 'glass': 'rgba(35,42,53,0.92)', 'glass-line': 'rgba(255,255,255,0.06)' } } },
  // Owner's directive 2026-12-14 ("Dark Institutional"): near-black workstation palette, as an alternative start.
  { id: 'shipped:institutional-dark', name: 'Institutional Dark (trader dashboard)', config: { values: {
    'brand': '#16c784', 'brand-hover': '#2bd593', 'on-brand': '#0b0e11', 'gold-soft': '#2bd593', 'accent': '#16c784', 'fill-start': '#16c784', 'fill-end': '#16c784', 'on-fill': '#0b0e11',
    'ground': '#0b0e11', 'ground-2': '#0b0e11', 'surface-1': '#11161c', 'surface-2': '#171d25', 'surface-3': '#1d2630', 'card-top': '#11161c', 'card-bottom': '#11161c',
    'ink': '#e8edf3', 'ink-muted': '#9aa6b2', 'ink-faint': '#65717e', 'line': '#27313b', 'line-strong': '#334050',
    'buy': '#16c784', 'sell': '#ea3943', 'warning': '#f0b90b', 'info': '#3b82f6', 'sidebar-bg': '#0b0e11', 'topbar-bg': '#0b0e11' } } },
  { id: 'shipped:minimal', name: 'Minimal Interface', config: { values: {
    'motion': 'reduced', 'hover': 'off', 'radius-sm': '4px', 'radius-md': '6px', 'radius-lg': '8px', 'card-top': '#131416', 'card-bottom': '#131416',
    'font-heading': 'system', 'page-title-tracking': '0em' } } },
];
