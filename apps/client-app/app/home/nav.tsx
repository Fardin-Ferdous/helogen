'use client';
import { useEffect, useRef, useState } from 'react';
import { LangSwitch } from '../(auth)/lang-switch';

type Labels = { markets?: string; main: string; features: string; how: string; safety: string; signin: string; open: string; menu: string; close: string };
const SECTIONS = ['markets', 'features', 'how', 'safety'] as const;

/**
 * Home page navigation: transparent over the hero, glass once you scroll; the link of the section in view is marked
 * by a sliding underline; on phones a full-screen menu (Escape or a link closes it, focus returns to the button).
 */
/** `brand`: the site name (the logo link's name); `name`: the company name shown next to the crest, in capitals (owner). */
export function HomeNav({ brand, name, labels, markets = false }: { brand: string; name: string; labels: Labels; markets?: boolean }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [bar, setBar] = useState<{ x: number; w: number } | null>(null);

  // Which section is in view
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) if (en.isIntersecting) setActive(en.target.id);
      },
      { rootMargin: '-45% 0px -50% 0px' },
    );
    for (const id of SECTIONS) { const el = document.getElementById(id); if (el) io.observe(el); }
    const hero = document.querySelector('.hm-hero, .st-hero');
    const heroIo = new IntersectionObserver(([en]) => { if (en?.isIntersecting) setActive(null); }, { threshold: 0.5 });
    if (hero) heroIo.observe(hero);
    return () => { io.disconnect(); heroIo.disconnect(); };
  }, []);

  // Move the underline under the active (or hovered) link
  const place = (id: string | null) => {
    const list = listRef.current;
    const a = id ? list?.querySelector<HTMLElement>(`a[href="#${id}"]`) : null;
    if (!list || !a) return setBar(null);
    const lr = list.getBoundingClientRect(), r = a.getBoundingClientRect();
    setBar({ x: r.left - lr.left, w: r.width });
  };
  useEffect(() => { place(active); }, [active]);

  // Full-screen menu: lock scroll, Escape closes, focus goes back to the button
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    const btn = btnRef.current; // the menu button is always on the page; focus returns to it on close
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); btn?.focus(); };
  }, [open]);

  // "Markets" only when the page has the live market view (otherwise there is no #markets to go to).
  // The logo on the home page goes back to the top (the hero) without reloading the page.
  const toTop = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0 || window.location.pathname !== '/') return;
    e.preventDefault();
    setOpen(false);
    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    history.replaceState(null, '', '/');
  };
  const links = SECTIONS.filter((id) => id !== 'markets' || (markets && labels.markets)).map((id) => ({ id, label: labels[id] ?? '' }));
  return (
    <header className="hm-nav" data-open={open}>
      <nav className="hm-nav__inner" aria-label={labels.main}>
        <a className="hm-logo" href="/" aria-label={brand} onClick={toTop}>
          <span className="mark" aria-hidden="true" />
          <span className="hm-logo__word">{name}</span><span className="hm-logo__dot" aria-hidden="true" />
        </a>
        <ul className="hm-nav__links" ref={listRef} onMouseLeave={() => place(active)}>
          {links.map((l) => (
            <li key={l.id}>
              <a href={`#${l.id}`} aria-current={active === l.id ? 'location' : undefined} onMouseEnter={() => place(l.id)} onFocus={() => place(l.id)} onBlur={() => place(active)}>
                {l.label}
              </a>
            </li>
          ))}
          <span className="hm-nav__bar" aria-hidden="true" style={bar ? { transform: `translateX(${bar.x}px)`, width: bar.w, opacity: 1 } : { opacity: 0 }} />
        </ul>
        <div className="hm-nav__actions">
          <LangSwitch />
          <a className="hm-nav__signin" href="/login">{labels.signin}</a>
          <a className="h-btn h-btn--primary hm-nav__open" href="/signup">{labels.open}<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg></a>
          <button
            ref={btnRef}
            type="button"
            className="hm-burger"
            aria-expanded={open}
            aria-controls="hm-menu"
            aria-label={open ? labels.close : labels.menu}
            onClick={() => setOpen((o) => !o)}
          >
            <span /><span />
          </button>
        </div>
      </nav>
      <div id="hm-menu" className="hm-menu" hidden={!open}>
        <ul>
          {links.map((l, i) => (
            <li key={l.id} style={{ ['--i' as string]: i }}>
              <a href={`#${l.id}`} onClick={() => setOpen(false)}>{l.label}</a>
            </li>
          ))}
          <li style={{ ['--i' as string]: links.length }}><a href="/login">{labels.signin}</a></li>
        </ul>
        <a className="h-btn h-btn--primary h-btn--lg h-btn--full" href="/signup">{labels.open}</a>
      </div>
    </header>
  );
}
