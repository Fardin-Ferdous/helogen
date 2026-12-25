'use client';
// Put inside the card a menu "Edit" / "Change…" link opened (the page reloads with ?edit=…). The form usually sits
// under a long table, so without this the click looked like it did nothing. On load the card scrolls into view
// (below the sticky top bar) and its first field gets focus. Renders an empty, hidden marker.
import { useEffect, useRef } from 'react';

export function FocusHere() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const card = ref.current?.closest<HTMLElement>('.h-card') ?? ref.current?.parentElement;
    if (!card) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    const field = card.querySelector<HTMLElement>('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])');
    field?.focus({ preventScroll: true });
  }, []);
  return <span ref={ref} hidden />;
}
