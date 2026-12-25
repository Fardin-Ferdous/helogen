'use client';
// Small drop-down for the terminal (menus under header and toolbar buttons). Closes on Esc, on a click outside and
// after a choice. Keyboard: the trigger is a real button; the menu holds real buttons and links.
// The menu is placed with fixed coordinates from the trigger, so toolbars that scroll sideways do not clip it.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

export function Pop({ label, trigger, children, align = 'start', className = '', btnClass = 'tm-ib', title, pressed, onClosed, open: forced, onOpenChange }: {
  label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; align?: 'start' | 'end';
  className?: string; btnClass?: string; title?: string; pressed?: boolean;
  /** Called after the menu closes (to reset an inner view). */
  onClosed?: () => void;
  /** Controlled use (a keyboard shortcut can open it). */
  open?: boolean; onOpenChange?: (v: boolean) => void;
}) {
  const [own, setOwn] = useState(false);
  const open = forced ?? own;
  const setOpen = useCallback((v: boolean) => { if (forced === undefined) setOwn(v); onOpenChange?.(v); }, [forced, onOpenChange]);
  const was = useRef(false);
  useEffect(() => { if (was.current && !open) onClosed?.(); was.current = open; }, [open, onClosed]);
  const box = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open || !box.current) { setAt(null); return; }
    const place = () => {
      const r = box.current!.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const h = menu.current?.offsetHeight ?? 0;
      // Below the button when it fits, else above it (menus at the bottom of the chart), else as low as fits.
      const y: CSSProperties = r.bottom + 6 + h <= vh - 4 ? { top: r.bottom + 6, bottom: 'auto' } : r.top - 6 - h >= 4 ? { top: 'auto', bottom: vh - r.top + 6 } : { top: Math.max(4, vh - h - 4), bottom: 'auto' };
      if (className.includes('tm-pop--side')) setAt({ position: 'fixed', top: Math.max(4, Math.min(r.top, vh - h - 4)), bottom: 'auto', left: r.right + 8 });
      else if (align === 'end') setAt({ position: 'fixed', ...y, right: Math.max(4, vw - r.right) });
      else setAt({ position: 'fixed', ...y, left: Math.max(4, Math.min(r.left, vw - (menu.current?.offsetWidth ?? 0) - 4)) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, align, className]);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open, setOpen]);
  return (
    <span className={`tm-pop ${className}`} ref={box}>
      <button type="button" className={`${btnClass}${open || pressed ? ' is-on' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={title ?? label}
        onClick={() => setOpen(!open)}>{trigger}</button>
      {open ? <div ref={menu} className={`tm-menu tm-menu--${align}`} role="menu" aria-label={label} style={at ?? { visibility: 'hidden' }}>{children(() => setOpen(false))}</div> : null}
    </span>
  );
}
