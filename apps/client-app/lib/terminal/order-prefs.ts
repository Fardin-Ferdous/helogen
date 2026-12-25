// Order form preferences kept in the browser (owner, 2026-12-14): which form (Regular / One-click / Risk) and the
// volume. Only a choice and a number, no secrets. Checked again on read; the server checks every order anyway.
export const FORMS = ['regular', 'oneClick', 'risk'] as const;
export type Form = (typeof FORMS)[number];
export const isForm = (v: unknown): v is Form => typeof v === 'string' && (FORMS as readonly string[]).includes(v);
/** A volume the customer may send: 0.01 to 100 lots, at most 2 decimals. */
export const isVolumeText = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{1,3}(\.\d{1,2})?$/.test(v) && Number(v) >= 0.01 && Number(v) <= 100;
