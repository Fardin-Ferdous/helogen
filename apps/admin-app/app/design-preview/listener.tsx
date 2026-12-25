'use client';
// Applies the Design Studio's unsaved settings to this preview as they change. Only messages from this same staff
// panel (same origin, the parent window) are read, and only checked custom properties are set: designVars runs the
// same checks as the server, so nothing typed can become anything but a valid design value.
import { useEffect } from 'react';
import { designVars, type DesignConfig } from '@helogen/content/design';

export function PreviewListener() {
  useEffect(() => {
    // The panel's own published look is removed here: the Studio always sends the complete design to show.
    document.getElementById('site-design')?.remove();
    const root = document.documentElement;
    let applied: string[] = [];
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const d = e.data as { type?: unknown; design?: DesignConfig } | null;
      if (!d || d.type !== 'helogen-design-preview' || !d.design || typeof d.design !== 'object') return;
      const { vars, attrs } = designVars(d.design);
      // On the page root and on every themed element (UIProvider re-declares the tokens there), like the site CSS.
      const els = [root, ...document.querySelectorAll<HTMLElement>('[data-theme]')];
      for (const el of els) { for (const k of applied) el.style.removeProperty(k); for (const [k, v] of vars) el.style.setProperty(k, v); }
      applied = vars.map(([k]) => k);
      root.dataset.motion = attrs.motion;
      root.dataset.hover = attrs.hover;
    };
    window.addEventListener('message', onMessage);
    window.parent?.postMessage({ type: 'helogen-design-preview-ready' }, window.location.origin);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return null;
}
