// Pictures for the "Image" drawing tool (owner's brief 2026-12-14). A picture the customer picks from their own device
// is redrawn small in the browser (at most 640 px, WebP or JPEG) and kept only in this browser: it is never uploaded.
// Pure checks: what comes back from storage is checked again before it is drawn.
export const IMAGE_MAX_SIDE = 640;
export const IMAGES_MAX = 8;
/** About 225 KB of picture once encoded (8 pictures stay well inside the browser's storage). */
export const IMAGE_MAX_CHARS = 300_000;
/** Files bigger than this are refused before they are read. */
export const IMAGE_FILE_MAX = 10 * 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
const ID = /^[A-Za-z0-9_-]{4,40}$/;

/** A picture as a data URL we made ourselves: PNG, JPEG or WebP, base64, not too big (never SVG: it can carry script). */
export const isImageData = (v: unknown): v is string => typeof v === 'string' && v.length <= IMAGE_MAX_CHARS && DATA_URL.test(v);
export function isImageStore(v: unknown): v is Record<string, string> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const e = Object.entries(v as Record<string, unknown>);
  return e.length <= IMAGES_MAX && e.every(([k, d]) => ID.test(k) && isImageData(d));
}
/** The pictures still used by a drawing (the others are dropped when a new one is added). */
export function keepUsed(store: Record<string, string>, used: ReadonlySet<string>): Record<string, string> {
  return Object.fromEntries(Object.entries(store).filter(([k]) => used.has(k)));
}
/** Width and height that fit inside `max` × `max`, keeping the shape. */
export function fitSize(w: number, h: number, max = IMAGE_MAX_SIDE): { w: number; h: number } {
  if (!(w > 0 && h > 0)) return { w: 0, h: 0 };
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
