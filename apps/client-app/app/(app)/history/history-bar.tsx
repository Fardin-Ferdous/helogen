'use client';
// Transaction history filter pills (owner's screenshots, 2026-12-13): date (last 3 / 7 / 30 days, last 3 months, or a
// custom range on a two-month calendar), transaction type, status and account. They only change the address; the
// server reads every value again (lib/history-filter.ts) and the money service checks ownership.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useUI } from '@helogen/ui';
import { KINDS, PERIODS, STATES, type Parsed } from '@/lib/history-filter';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

export function HistoryBar({ f, accounts, today }: { f: Parsed; accounts: { id: string; name: string }[]; today: string }) {
  const { t, locale } = useUI();
  const router = useRouter();
  const [open, setOpen] = useState<null | 'date' | 'kind' | 'state' | 'account'>(null);
  const [custom, setCustom] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const lang = locale === 'bn' ? 'bn-BD' : 'en-GB';

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (bar.current && !bar.current.contains(e.target as Node)) { setOpen(null); setCustom(false); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setCustom(false); } };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [open]);

  const go = (p: Partial<Record<'period' | 'from' | 'to' | 'kind' | 'state' | 'account', string | null>>) => {
    const all: Record<string, string | null> = { period: f.period, from: f.from, to: f.to, kind: f.kind, state: f.state, account: f.account, ...p };
    if (all.period !== 'custom') { all.from = null; all.to = null; }
    if (all.period === '7d') all.period = null;
    const s = new URLSearchParams();
    for (const [k, v] of Object.entries(all)) if (v) s.set(k, v);
    setOpen(null); setCustom(false);
    router.push(`/history${s.size ? `?${s.toString()}` : ''}`);
  };
  const fmt = (v: string) => new Date(`${v}T00:00:00Z`).toLocaleDateString(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const dateLabel = f.period === 'custom' && f.from && f.to ? (f.from === f.to ? fmt(f.from) : `${fmt(f.from)} – ${fmt(f.to)}`) : t(`th.p.${f.period as '7d'}`);
  const accLabel = f.account ? accounts.find((a) => a.id === f.account)?.name ?? t('th.allAccounts') : t('th.allAccounts');

  const pill = (id: 'date' | 'kind' | 'state' | 'account', label: ReactNode, on: boolean, icon?: ReactNode) => (
    <button type="button" className={`th-pill${on ? ' is-on' : ''}`} aria-haspopup="menu" aria-expanded={open === id}
      onClick={() => { setOpen(open === id ? null : id); setCustom(false); }}>
      {icon}<span>{label}</span><Chevron up={open === id} />
    </button>
  );
  const item = (label: string, selected: boolean, onClick: () => void, extra?: ReactNode) => (
    <button type="button" role="menuitemradio" aria-checked={selected} className={`th-menu__item${selected ? ' is-on' : ''}`} onClick={onClick}>
      <span>{label}</span>{extra}
    </button>
  );

  return (
    <div className="th-bar" ref={bar}>
      <div className="th-pillwrap">
        {pill('date', dateLabel, true, <Calendar />)}
        {open === 'date' ? (
          <div className="th-pop">
            <div className="th-menu" role="menu" aria-label={t('th.date')}>
              {PERIODS.map((p) => item(t(`th.p.${p}`), f.period === p && !custom, () => go({ period: p })))}
              {item(t('th.p.custom'), f.period === 'custom' || custom, () => setCustom(!custom), <Arrow d={custom ? 'M15 6l-6 6 6 6' : 'M9 6l6 6-6 6'} />)}
            </div>
            {custom ? <TwoMonths today={today} lang={lang} from={f.from} to={f.to} onPick={(a, b) => go({ period: 'custom', from: a, to: b })} /> : null}
          </div>
        ) : null}
      </div>
      <div className="th-pillwrap">
        {pill('kind', f.kind ? t(`th.k.${f.kind}`) : t('th.allTypes'), !!f.kind)}
        {open === 'kind' ? (
          <div className="th-pop"><div className="th-menu" role="menu" aria-label={t('th.type')}>
            {item(t('th.allTypes'), !f.kind, () => go({ kind: null }))}
            {KINDS.map((k) => item(t(`th.k.${k}`), f.kind === k, () => go({ kind: k })))}
          </div></div>
        ) : null}
      </div>
      <div className="th-pillwrap">
        {pill('state', f.state ? t(`th.s.${f.state}`) : t('th.allStatuses'), !!f.state)}
        {open === 'state' ? (
          <div className="th-pop"><div className="th-menu" role="menu" aria-label={t('th.status')}>
            {item(t('th.allStatuses'), !f.state, () => go({ state: null }))}
            {STATES.map((s) => item(t(`th.s.${s}`), f.state === s, () => go({ state: s })))}
          </div></div>
        ) : null}
      </div>
      <div className="th-pillwrap">
        {pill('account', accLabel, !!f.account)}
        {open === 'account' ? (
          <div className="th-pop"><div className="th-menu" role="menu" aria-label={t('th.account')}>
            {item(t('th.allAccounts'), !f.account, () => go({ account: null }))}
            {accounts.map((a) => item(a.name, f.account === a.id, () => go({ account: a.id })))}
          </div></div>
        ) : null}
      </div>
    </div>
  );
}

/** Two months side by side (last month and this one), Sunday first; pick a start and an end day. */
function TwoMonths({ today, lang, from, to, onPick }: { today: string; lang: string; from: string | null; to: string | null; onPick: (a: string, b: string) => void }) {
  const { t } = useUI();
  const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7)) - 1;
  const [base, setBase] = useState<[number, number]>(() => { const d = new Date(Date.UTC(ty, tm - 1, 1)); return [d.getUTCFullYear(), d.getUTCMonth()]; });
  const [start, setStart] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const second = (() => { const d = new Date(Date.UTC(base[0], base[1] + 1, 1)); return [d.getUTCFullYear(), d.getUTCMonth()] as [number, number]; })();
  const canNext = second[0] < ty || (second[0] === ty && second[1] < tm);
  const step = (n: number) => { const d = new Date(Date.UTC(base[0], base[1] + n, 1)); setBase([d.getUTCFullYear(), d.getUTCMonth()]); };
  const lo = start ? (hover && hover < start ? hover : start) : from;
  const hi = start ? (hover && hover > start ? hover : start) : to;
  const pick = (v: string) => {
    if (!start) { setStart(v); return; }
    const [a, b] = v < start ? [v, start] : [start, v];
    onPick(a, b);
  };
  const month = ([y, m]: [number, number], first: boolean) => {
    const lead = new Date(Date.UTC(y, m, 1)).getUTCDay();
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const title = new Date(Date.UTC(y, m, 1)).toLocaleDateString(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return (
      <div className="th-cal">
        <div className="th-cal__head">
          {first ? <button type="button" className="th-cal__nav" onClick={() => step(-1)} aria-label={t('oh.prevMonth')}><Arrow d="M15 6l-6 6 6 6" /></button> : <span className="th-cal__nav" />}
          <strong>{title}</strong>
          {!first ? <button type="button" className="th-cal__nav" disabled={!canNext} onClick={() => step(1)} aria-label={t('oh.nextMonth')}><Arrow d="M9 6l6 6-6 6" /></button> : <span className="th-cal__nav" />}
        </div>
        <div className="th-cal__grid" role="grid" aria-label={title}>
          {(['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa'] as const).map((d) => <span key={d} className="th-cal__wd" role="columnheader">{t(`oh.wd.${d}`)}</span>)}
          {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
          {Array.from({ length: days }, (_, i) => {
            const v = iso(y, m, i + 1);
            const edge = v === lo || v === hi;
            const inside = !!lo && !!hi && v > lo && v < hi;
            return (
              <button key={v} type="button" role="gridcell" disabled={v > today} aria-pressed={edge}
                className={`th-cal__d${edge ? ' is-edge' : ''}${inside ? ' is-in' : ''}${v === today ? ' is-today' : ''}`}
                aria-label={new Date(`${v}T00:00:00Z`).toLocaleDateString(lang, { dateStyle: 'full', timeZone: 'UTC' })}
                onClick={() => pick(v)} onMouseEnter={() => (start ? setHover(v) : null)}>{i + 1}</button>
            );
          })}
        </div>
      </div>
    );
  };
  return (
    <div className="th-cals" onMouseLeave={() => setHover(null)}>
      {month(base, true)}
      {month(second, false)}
      <p className="th-cals__hint small" aria-live="polite">{start ? t('th.pickEnd') : t('th.pickStart')}</p>
    </div>
  );
}

const Chevron = ({ up }: { up: boolean }) => <svg className="th-chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={up ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></svg>;
const Arrow = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const Calendar = () => <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="5" width="16" height="15" rx="2.5" /><path d="M8 3v4M16 3v4M4 10h16" /></svg>;
