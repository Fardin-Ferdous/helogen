// Drawing templates (owner's brief 2026-12-14): a drawing's look saved under a name for its tool, and one look per
// tool used for new drawings ("Save as default"). Kept in this browser only and checked again when read back.
import { isShape, newShape, cleanName, isShapeKind, toolDef, type Shape, type ShapeKind } from './shapes';

/** The parts of a drawing that are its look (never its points, text, name or lock). */
export const STYLE_KEYS = ['color', 'width', 'dash', 'fill', 'labels', 'textColor', 'size', 'op', 'extL', 'extR', 'stats', 'lv', 'lvc'] as const;
export type DrawingStyle = Partial<Pick<Shape, (typeof STYLE_KEYS)[number]>>;
export const TEMPLATES_PER_TOOL = 10;
export const TEMPLATE_KEY = 'tm_drawtpl';

export interface TemplateStore {
  /** Named looks for each tool. */
  named: Partial<Record<ShapeKind, { name: string; style: DrawingStyle }[]>>;
  /** The look new drawings of a tool start with. */
  def: Partial<Record<ShapeKind, DrawingStyle>>;
}
export const EMPTY_TEMPLATES: TemplateStore = { named: {}, def: {} };

export function styleOf(s: Shape): DrawingStyle {
  const out: Record<string, unknown> = {};
  for (const k of STYLE_KEYS) if (s[k] !== undefined) out[k] = s[k];
  return out as DrawingStyle;
}
/** The drawing with a saved look put on it; unchanged when the look does not fit this drawing. */
export function applyStyle(s: Shape, style: DrawingStyle): Shape {
  const base: Record<string, unknown> = { ...s };
  for (const k of STYLE_KEYS) delete base[k];
  const next = { ...newShape(s.kind, s.pts, s.id), ...base, ...style } as Shape;
  // Keep what the tool always needs (text, icon, picture...) from the drawing itself.
  return isShape(next) ? next : s;
}
const PROBE: Record<number, { t: number; p: number }[]> = {};
const probe = (k: ShapeKind) => {
  const d = toolDef(k);
  const n = typeof d.points === 'number' ? d.stores ?? d.points : 3;
  return (PROBE[n] ??= Array.from({ length: n }, (_, i) => ({ t: 1_700_000_000_000 + i * 60_000, p: 100 + i })));
};
const EXTRA: Partial<Record<ShapeKind, Partial<Shape>>> = { emoji: { emoji: '👍' }, icon: { icon: 'star' }, image: { img: 'pic-probe' } };
/** A look is usable for a tool when a fresh drawing of that tool wearing it passes the storage check. */
export function isStyleFor(kind: ShapeKind, v: unknown): v is DrawingStyle {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  if (!Object.keys(v).every((k) => (STYLE_KEYS as readonly string[]).includes(k))) return false;
  return isShape({ ...newShape(kind, probe(kind), 'probe-id', EXTRA[kind] ?? {}), ...(v as object) });
}
export function isTemplateStore(v: unknown): v is TemplateStore {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== 2 || !o.named || !o.def || typeof o.named !== 'object' || typeof o.def !== 'object' || Array.isArray(o.named) || Array.isArray(o.def)) return false;
  const named = Object.entries(o.named as Record<string, unknown>);
  const def = Object.entries(o.def as Record<string, unknown>);
  if (named.length > 120 || def.length > 120) return false;
  return named.every(([k, list]) => isShapeKind(k) && Array.isArray(list) && list.length <= TEMPLATES_PER_TOOL
      && list.every((x) => x && typeof x === 'object' && Object.keys(x).length === 2 && cleanName((x as { name: unknown }).name) === (x as { name: unknown }).name && isStyleFor(k, (x as { style: unknown }).style))
      && new Set(list.map((x) => (x as { name: string }).name)).size === list.length)
    && def.every(([k, st]) => isShapeKind(k) && isStyleFor(k, st));
}
/** Save (or replace, by name) a named look for a tool; null when the name is not usable or the tool's list is full. */
export function saveTemplate(st: TemplateStore, kind: ShapeKind, name: string, style: DrawingStyle): TemplateStore | null {
  const n = cleanName(name);
  if (!n || !isStyleFor(kind, style)) return null;
  const list = st.named[kind] ?? [];
  const rest = list.filter((x) => x.name !== n);
  if (rest.length >= TEMPLATES_PER_TOOL) return null;
  return { ...st, named: { ...st.named, [kind]: [...rest, { name: n, style }] } };
}
export function removeTemplate(st: TemplateStore, kind: ShapeKind, name: string): TemplateStore {
  const list = (st.named[kind] ?? []).filter((x) => x.name !== name);
  const named = { ...st.named };
  if (list.length) named[kind] = list; else delete named[kind];
  return { ...st, named };
}
export function setDefault(st: TemplateStore, kind: ShapeKind, style: DrawingStyle | null): TemplateStore {
  const def = { ...st.def };
  if (style && isStyleFor(kind, style)) def[kind] = style; else delete def[kind];
  return { ...st, def };
}
