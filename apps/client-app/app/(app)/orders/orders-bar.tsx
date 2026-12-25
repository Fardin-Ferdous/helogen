'use client';
// The Order history controls (owner's screenshots, 2026-12-13): the account list, Closed / Open orders, the date button
// ("All time" or the chosen days) with its range picker, and Download CSV. They only change the address; the server
// checks every value again (own accounts only, parseRange for the days).
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useUI } from '@helogen/ui';

interface Option { id: string; name: string; number: string }
const MONTHS_BACK = 36;
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

export function OrdersBar({ accounts, account, view, from, to, csv, today }: {
  accounts: Option[]; account: string; view: 'closed' | 'open'; from: string | null; to: string | null; csv: string | null; today: string;
}) {
  const { t, locale } = useUI();
  const router = useRouter();
  const go = (p: Record<string, string | null>) => {
    const s = new URLSearchParams();
    const all = { account, view, from, to, ...p };
    for (const [k, v] of Object.entries(all)) if (v) s.set(k, v);
    router.push(`/orders?${s.toString()}`);
  };
  const lang = locale === 'bn' ? 'bn-BD' : 'en-GB';
  const fmt = (v: string, year = true) => new Date(`${v}T00:00:00Z`).toLocaleDateString(lang, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  const label = from && to ? (from === to ? fmt(from) : `${fmt(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmt(to)}`) : t('oh.allTime');
  const current = accounts.find((a) => a.id === account);

  return (
    <div className="oh-bar">
      <label className="oh-account">
        <span className="oh-account__label">{t('ord.account')}</span>
        <span className="oh-select">
          <select value={account} onChange={(e) => go({ account: e.target.value, cursor: null })} aria-label={t('ord.account')}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{`${a.name} #${a.number}`}</option>)}
          </select>
          <span className="oh-select__shown" aria-hidden="true">{current ? <>{current.name} <span>#{current.number}</span></> : null}</span>
          <Chevron />
        </span>
      </label>
      <div className="oh-row">
        <div className="oh-toggle" role="group" aria-label={t('oh.which')}>
          <button type="button" aria-pressed={view === 'closed'} onClick={() => go({ view: 'closed' })}>{t('oh.closed')}</button>
          <button type="button" aria-pressed={view === 'open'} onClick={() => go({ view: 'open' })}>{t('oh.open')}</button>
        </div>
        <DateRange label={label} from={from} to={to} today={today} lang={lang}
          onApply={(a, b) => go({ from: a, to: b })} onAll={() => go({ from: null, to: null })} />
        {csv
          ? <a className="h-btn h-btn--secondary h-btn--md oh-csv" href={csv} download><Download />{t('oh.csv')}</a>
          : <button type="button" className="h-btn h-btn--secondary h-btn--md oh-csv" disabled title={t(view === 'open' ? 'oh.csvClosedOnly' : 'oh.csvNone')}><Download />{t('oh.csv')}</button>}
      </div>
    </div>
  );
}

function DateRange({ label, from, to, today, lang, onApply, onAll }: {
  label: string; from: string | null; to: string | null; today: string; lang: string;
  onApply: (a: string, b: string) => void; onAll: () => void;
}) {
  const { t } = useUI();
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState<string | null>(from);
  const [end, setEnd] = useState<string | null>(to);
  const [hover, setHover] = useState<string | null>(null);
  const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7)) - 1;
  const [month, setMonth] = useState<[number, number]>([ty, tm]);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  const show = () => {
    setStart(from); setEnd(to); setHover(null);
    const base = to ?? today;
    setMonth([Number(base.slice(0, 4)), Number(base.slice(5, 7)) - 1]);
    setOpen(true);
  };
  const close = () => { setOpen(false); btn.current?.focus(); };
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open]);

  const [y, m] = month;
  const first = new Date(Date.UTC(y, m, 1));
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const months = Array.from({ length: MONTHS_BACK }, (_, i) => { const d = new Date(Date.UTC(ty, tm - i, 1)); return [d.getUTCFullYear(), d.getUTCMonth()] as [number, number]; });
  const monthName = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 1)).toLocaleDateString(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const oldest = months[months.length - 1]!;
  const canPrev = y > oldest[0] || (y === oldest[0] && m > oldest[1]);
  const canNext = y < ty || (y === ty && m < tm);
  const step = (n: number) => { const d = new Date(Date.UTC(y, m + n, 1)); setMonth([d.getUTCFullYear(), d.getUTCMonth()]); };
  const pick = (v: string) => {
    if (!start || end) { setStart(v); setEnd(null); return; }
    if (v < start) { setEnd(start); setStart(v); } else setEnd(v);
  };
  const lo = start && (end ?? hover) ? (start < (end ?? hover)! ? start : (end ?? hover)!) : start;
  const hi = start && (end ?? hover) ? (start < (end ?? hover)! ? (end ?? hover)! : start) : start;
  const short = (v: string) => new Date(`${v}T00:00:00Z`).toLocaleDateString(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' });

  return (
    <div className="oh-date">
      <button ref={btn} type="button" className="oh-date__btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => (open ? close() : show())}>
        <Calendar /><span>{label}</span><Chevron />
      </button>
      {open ? (
        <div ref={box} className="oh-pick" role="dialog" aria-label={t('oh.pickTitle')}>
          <div className="oh-pick__head">
            <p className="oh-pick__title">{t('oh.pickTitle')}</p>
            {from ? <button type="button" className="oh-pick__all" onClick={() => { setOpen(false); onAll(); }}>{t('oh.allTime')}</button> : null}
          </div>
          <p className="oh-pick__range" aria-live="polite">
            <span className={!start || !end ? 'is-on' : undefined}>{start ? short(start) : t('oh.start')}</span>
            <span aria-hidden="true"> — </span>
            <span className={start && !end ? 'is-on' : undefined}>{end ? short(end) : t('oh.end')}</span>
          </p>
          <div className="oh-pick__nav">
            <span className="oh-pick__month">
              <select value={`${y}-${m}`} onChange={(e) => { const [a, b] = e.target.value.split('-').map(Number); setMonth([a!, b!]); }} aria-label={t('oh.month')}>
                {months.map(([yy, mm]) => <option key={`${yy}-${mm}`} value={`${yy}-${mm}`}>{monthName(yy, mm)}</option>)}
              </select>
              <span aria-hidden="true">{monthName(y, m)}</span><Chevron />
            </span>
            <span className="oh-pick__arrows">
              <button type="button" disabled={!canPrev} onClick={() => step(-1)} aria-label={t('oh.prevMonth')}><Arrow d="M15 6l-6 6 6 6" /></button>
              <button type="button" disabled={!canNext} onClick={() => step(1)} aria-label={t('oh.nextMonth')}><Arrow d="M9 6l6 6-6 6" /></button>
            </span>
          </div>
          <div className="oh-cal" role="grid" aria-label={monthName(y, m)} onMouseLeave={() => setHover(null)}>
            {(['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'] as const).map((d) => <span key={d} className="oh-cal__wd" role="columnheader">{t(`oh.wd.${d}`)}</span>)}
            {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
            {Array.from({ length: days }, (_, i) => {
              const v = iso(y, m, i + 1);
              const future = v > today;
              const edge = v === lo || v === hi;
              const inside = !!lo && !!hi && v > lo && v < hi;
              return (
                <button key={v} type="button" role="gridcell" disabled={future}
                  className={`oh-cal__d${edge ? ' is-edge' : ''}${inside ? ' is-in' : ''}${v === today ? ' is-today' : ''}`}
                  aria-pressed={edge} aria-label={new Date(`${v}T00:00:00Z`).toLocaleDateString(lang, { dateStyle: 'full', timeZone: 'UTC' })}
                  onClick={() => pick(v)} onMouseEnter={() => (start && !end ? setHover(v) : null)}>{i + 1}</button>
              );
            })}
          </div>
          <div className="oh-pick__foot">
            <button type="button" className="h-btn h-btn--secondary h-btn--md" onClick={close}>{t('oh.cancel')}</button>
            <button type="button" className="h-btn h-btn--primary h-btn--md" disabled={!start}
              onClick={() => { if (!start) return; setOpen(false); onApply(start, end ?? start); }}>{t('oh.apply')}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const Chevron = () => <svg className="oh-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>;
const Arrow = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const Calendar = () => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="5" width="16" height="15" rx="2.5" /><path d="M8 3v4M16 3v4M4 10h16M11.5 14h1v1h-1z" /></svg>;
const Download = () => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 19h14" /></svg>;
