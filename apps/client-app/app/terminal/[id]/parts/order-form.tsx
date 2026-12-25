'use client';
// Order form of the right panel. Safety (CLAUDE.md): a market order never sends a price (the server fills at its own
// live price); a pending order sends only the level the customer chose. Every order has a fresh idempotency key and
// the buttons lock until the answer arrives. The server checks session, owner, flags, hours and margin again.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { Icon, I } from './icons';
import { Pop } from './pop';

export type Side = 'buy' | 'sell';
type Preview = { ok: true; marginMinor: string; freeAfterMinor: string; enough: boolean; slMinor?: string; tpMinor?: string } | { ok: false; message?: string };
type Post = (body: Record<string, unknown>) => Promise<{ ok: boolean; message?: string; ticket?: string }>;

export const newKey = () => { const b = new Uint8Array(16); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(''); };
/** "1.08500" → 108500 points (string maths, no float rounding). null when it is not a plain number. */
export const toPoints = (s: string, d: number): number | null => {
  const v = s.trim();
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(v)) return null;
  const [i, f = ''] = v.split('.') as [string, string?];
  if (f.length > d) return null;
  return Number(i + f.padEnd(d, '0'));
};
export const fromPoints = (p: number, d: number) => {
  if (d === 0) return String(p);
  const s = String(Math.max(0, Math.round(p))).padStart(d + 1, '0');
  return `${s.slice(0, -d)}.${s.slice(-d)}`;
};
/** Price step for the +/- buttons: one pip on 3- and 5-digit prices, else one point. */
const stepOf = (d: number) => (d === 3 || d === 5 ? 10 : 1);
const centi = (v: string) => { const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(v.trim()); return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null; };
export { spreadNumber } from '@/lib/terminal/symbols';
const lots = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;

/** Big-figure price: the last two (or three) digits stand out, like a dealer's quote board. */
function BigPrice({ text, digits }: { text: string; digits: number }) {
  const tail = digits === 3 || digits === 5 ? 1 : 0;
  const cut = text.length - tail;
  return <span className="tm-big">{text.slice(0, cut - 2)}<b>{text.slice(cut - 2, cut)}</b>{tail ? <sup>{text.slice(cut)}</sup> : null}</span>;
}

import { FORMS, type Form } from '@/lib/terminal/order-prefs';
export { isForm, isVolumeText, type Form } from '@/lib/terminal/order-prefs';
const FORM_KEY: Record<Form, MessageKey> = { regular: 'ht.form.regular', oneClick: 'ht.form.oneClick', risk: 'tm.form.risk' };
type LevelUnit = 'price' | 'pips';

export function OrderForm({ base, symbol, bid, ask, digits, spreadText, tradable, paused, chartOnly = false, pendingOn, kind, positionsCount, money, currency, post, say, refresh, onPlaced, pick, form, onForm, volume: sharedVol, onVolume }: {
  base: string; symbol: string; bid: string | null; ask: string | null; digits: number; spreadText: string | null;
  tradable: boolean; paused: boolean; /** The market is open only for closing (chart only for new trades). */ chartOnly?: boolean; pendingOn: boolean; kind: 'real' | 'demo'; positionsCount: number; money: (minor: string) => string; currency: string; post: Post;
  say: (tone: 'ok' | 'error', text: string) => void; refresh: () => Promise<void>; onPlaced: (mode: 'market' | 'pending') => void;
  /** Sell / Buy pressed on the chart toolbar (same as the buttons here). */
  pick?: { side: Side; n: number; price?: string } | null;
  /** Regular / One-click / Risk form and the volume live on the page, so hiding the panel or a reload keeps them. */
  form: Form; onForm: (f: Form) => void; volume: string; onVolume: (v: string) => void;
}) {
  const { t } = useUI();
  const [mode, setMode] = useState<'market' | 'pending'>('market');
  const [side, setSide] = useState<Side | null>(null);
  // The risk calculator works out its own volume, so it never changes the volume of the other two forms.
  const [riskVol, setRiskVol] = useState('');
  const [riskBusy, setRiskBusy] = useState(false);
  const volume = form === 'risk' ? riskVol : sharedVol;
  const setVolume = form === 'risk' ? setRiskVol : onVolume;
  const [price, setPrice] = useState('');
  const [tp, setTp] = useState('');
  const [sl, setSl] = useState('');
  const [tpUnit, setTpUnit] = useState<LevelUnit>('price');
  const [slUnit, setSlUnit] = useState<LevelUnit>('price');
  const [risk, setRisk] = useState('');
  const [riskMsg, setRiskMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mood, setMood] = useState<{ buy: number; sell: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false); // one order per press, even on a fast double click
  const bidP = bid ? toPoints(bid, digits) : null;
  const askP = ask ? toPoints(ask, digits) : null;
  const step = stepOf(digits);

  useEffect(() => { setSide(null); setPrice(''); setTp(''); setSl(''); setRisk(''); }, [symbol]);
  // Sentiment bar: Helogen customers' open lots on this market (only when enough people hold one).
  useEffect(() => {
    if (!symbol) return;
    let live = true;
    const get = () => fetch(`/api/terminal-sentiment?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store', credentials: 'same-origin' })
      .then(async (r) => { const j = (await r.json()) as { sentiment?: { buy: number; sell: number } | null }; if (live) setMood(j.sentiment ?? null); }).catch(() => undefined);
    void get();
    const h = window.setInterval(() => void get(), 60_000);
    return () => { live = false; window.clearInterval(h); };
  }, [symbol]);

  /** The price the order would open at (pending: the chosen price). */
  const entry = (s: Side): number | null => (mode === 'pending' ? toPoints(price, digits) : s === 'buy' ? askP : bidP);
  /** A level box in Price or Pips: pips are counted from the entry, away from it for take profit, towards loss for stop loss. */
  const level = (v: string, unit: LevelUnit, which: 'tp' | 'sl', s: Side | null): string => {
    if (!v.trim() || unit === 'price') return v.trim();
    const n = Number(v);
    const e = s ? entry(s) : null;
    if (!/^\d{1,6}(\.\d)?$/.test(v.trim()) || e === null || !s) return '';
    const dist = Math.round(n * step);
    const up = (which === 'tp') === (s === 'buy');
    const p = up ? e + dist : e - dist;
    return p > 0 ? fromPoints(p, digits) : '';
  };
  const tpPrice = level(tp, tpUnit, 'tp', side ?? 'buy');
  const slPrice = level(sl, slUnit, 'sl', side ?? 'buy');

  // Server preview (read only): margin, free margin after, and what TP / SL would make or lose.
  useEffect(() => {
    if (!symbol || centi(volume) === null || !tradable) { setPreview(null); return; }
    const ctl = new AbortController();
    const h = setTimeout(() => {
      fetch(base, { method: 'POST', credentials: 'same-origin', signal: ctl.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'preview', symbol, side: side ?? 'buy', volume: volume.trim(), stopLoss: slPrice, takeProfit: tpPrice }) })
        .then(async (r) => setPreview((await r.json()) as Preview)).catch(() => undefined);
    }, 350);
    return () => { clearTimeout(h); ctl.abort(); };
  }, [base, symbol, volume, side, tradable, positionsCount, slPrice, tpPrice]);

  // Risk calculator: the server says what the stop loss costs on 1 lot; the volume is the risk divided by that.
  useEffect(() => {
    if (form !== 'risk') { setRiskMsg(null); setRiskBusy(false); return; }
    const want = toPoints(risk, 2);
    setRiskVol('');
    if (want === null || want <= 0 || !slPrice || !tradable || (mode === 'pending' && !price.trim())) { setRiskBusy(false); setRiskMsg(risk && (want === null || want <= 0) ? t('tm.risk.bad') : null); return; }
    setRiskBusy(true);
    const ctl = new AbortController();
    const h = setTimeout(() => {
      fetch(base, { method: 'POST', credentials: 'same-origin', signal: ctl.signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'preview', symbol, side: side ?? 'buy', volume: '1', stopLoss: slPrice, ...(mode === 'pending' ? { price: price.trim() } : {}) }) })
        .then(async (r) => {
          const pv = (await r.json()) as Preview;
          if (!pv.ok) { setRiskMsg(pv.message ?? t('term.err.text')); return; }
          const loss = pv.slMinor ? -Number(pv.slMinor) : 0;
          if (!(loss > 0)) { setRiskMsg(t('tm.risk.side')); return; }
          const c = Math.floor((want * 100) / loss);
          if (c < 1) { setRiskMsg(t('tm.risk.small')); return; }
          setRiskVol(lots(Math.min(10_000, c))); setRiskMsg(null);
        }).catch(() => undefined).finally(() => { if (!ctl.signal.aborted) setRiskBusy(false); });
    }, 400);
    return () => { clearTimeout(h); ctl.abort(); };
  }, [form, risk, slPrice, base, symbol, side, tradable, t, mode, price]);

  const pendingKind = (s: Side): 'limit' | 'stop' | null => {
    const p = toPoints(price, digits);
    const ref = s === 'buy' ? askP : bidP;
    if (p === null || ref === null || p === ref) return null;
    return s === 'buy' ? (p < ref ? 'limit' : 'stop') : (p > ref ? 'limit' : 'stop');
  };
  const sideText = (s: Side) => t(s === 'buy' ? 'ht.buy' : 'ht.sell');
  const submit = async (s: Side) => {
    if (busy || lock.current) return;
    if (form === 'risk' && (!slPrice || riskMsg || riskBusy || centi(volume) === null)) { say('error', riskMsg ?? t('tm.risk.needSl')); return; }
    lock.current = true;
    setBusy(true);
    const common = { symbol, side: s, volume: volume.trim(), stopLoss: level(sl, slUnit, 'sl', s), takeProfit: level(tp, tpUnit, 'tp', s), idempotencyKey: newKey() };
    const r = mode === 'market' ? await post({ action: 'open', ...common }) : await post({ action: 'place', ...common, price: price.trim() });
    if (r.ok) {
      say('ok', mode === 'market' ? t('ht.done.open', { side: sideText(s), volume: volume.trim(), symbol, ticket: r.ticket ?? '' }) : t('ht.done.place', { ticket: r.ticket ?? '' }));
      setSide(null);
      onPlaced(mode);
    } else say('error', r.message ?? t('term.err.text'));
    await refresh();
    lock.current = false;
    setBusy(false);
  };
  const clickSide = (s: Side) => {
    if (!tradable) return;
    if (form === 'oneClick' && mode === 'market') void submit(s);
    else setSide(s);
  };
  useEffect(() => {
    if (!pick) return;
    // From the chart's right-click menu: a pending order at that price, still placed only with the button here.
    if (pick.price && pendingOn && tradable) { setMode('pending'); setPrice(pick.price); setSide(pick.side); return; }
    clickSide(pick.side);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per press (pick.n), not when the form changes
  }, [pick]);
  const bump = (v: string, set: (s: string) => void, dir: 1 | -1, from: number | null, unit: LevelUnit = 'price') => {
    if (unit === 'pips') { const n = Math.max(0, Math.round((Number(v) || 0) + dir)); set(String(n)); return; }
    const p = toPoints(v, digits) ?? from;
    if (p === null) return;
    set(fromPoints(Math.max(1, p + dir * step), digits));
  };
  const bumpVol = (dir: 1 | -1) => {
    const c = centi(volume) ?? 1;
    const st = c >= 1000 ? 100 : c >= 100 ? 10 : 1;
    setVolume(lots(Math.max(1, Math.min(10_000, c + dir * st))));
  };
  const kindNow = side && mode === 'pending' ? pendingKind(side) : null;
  const est = (m: string | undefined) => (m === undefined ? null : `≈ ${m.startsWith('-') ? '−' : '+'}${money(m.replace('-', ''))}`);
  const unitPick = (u: LevelUnit, set: (u: LevelUnit) => void, clear: () => void, label: string) => (
    <select className="tm-unitsel" aria-label={t('tm.level.unit', { what: label })} value={u} onChange={(e) => { set(e.target.value === 'pips' ? 'pips' : 'price'); clear(); }}>
      <option value="price">{t('tm.level.price')}</option><option value="pips">{t('tm.level.pips')}</option>
    </select>
  );

  return (
    <div className="tm-order">
      <Pop label={t('tm.form.label')} btnClass="tm-select tm-order__form" className="tm-pop--form" trigger={<><span>{t(FORM_KEY[form])}</span><Icon d={I.chevDown} size={18} /></>}>
        {(close) => FORMS.map((f) => (
          <button key={f} type="button" role="menuitemradio" aria-checked={form === f} className={`tm-menu__item${form === f ? ' is-on' : ''}`} onClick={() => { onForm(f); setSide(null); close(); }}>{t(FORM_KEY[f])}</button>
        ))}
      </Pop>
      <div className="tm-quote">
        <button type="button" className={`tm-q tm-q--sell${side === 'sell' ? ' is-on' : ''}`} disabled={!tradable || busy} aria-pressed={side === 'sell'} onClick={() => clickSide('sell')}>
          <span>{t('ht.sell')}</span>{bid ? <BigPrice text={bid} digits={digits} /> : '—'}
        </button>
        <button type="button" className={`tm-q tm-q--buy${side === 'buy' ? ' is-on' : ''}`} disabled={!tradable || busy} aria-pressed={side === 'buy'} onClick={() => clickSide('buy')}>
          <span>{t('ht.buy')}</span>{ask ? <BigPrice text={ask} digits={digits} /> : '—'}
        </button>
        {spreadText ? <span className="tm-spread tm-num" title={t('tm.spreadTip')}>{spreadText}</span> : null}
      </div>
      {mood ? (
        <div className="tm-mood" role="img" aria-label={t('tm.mood', { sell: String(mood.sell), buy: String(mood.buy) })} title={t('tm.moodTip')}>
          <span className="tm-mood__s tm-num">{mood.sell}%</span>
          <span className="tm-mood__bar"><i style={{ inlineSize: `${mood.sell}%` }} /></span>
          <span className="tm-mood__b tm-num">{mood.buy}%</span>
        </div>
      ) : null}
      {paused ? <p className="tm-warn" role="status">{t(chartOnly ? 'tm.chartOnly' : 'ht.paused')}</p> : null}
      <div className="tm-seg" role="tablist" aria-label={t('ht.market')}>
        <button type="button" role="tab" aria-selected={mode === 'market'} className={mode === 'market' ? 'is-on' : undefined} onClick={() => setMode('market')}>{t('ht.market')}</button>
        {pendingOn ? <button type="button" role="tab" aria-selected={mode === 'pending'} className={mode === 'pending' ? 'is-on' : undefined}
          onClick={() => { setMode('pending'); if (!price && bidP !== null) setPrice(fromPoints(bidP, digits)); }}>{t('ht.pending')}</button> : null}
      </div>
      {mode === 'pending' ? (
        <Stepper label={t('ht.openPrice')} value={price} onChange={setPrice} unit={kindNow ? t(`ht.kind.${side}_${kindNow}` as MessageKey) : ''}
          onLess={() => bump(price, setPrice, -1, bidP)} onMore={() => bump(price, setPrice, 1, askP)} />
      ) : null}
      {form === 'risk' ? (
        <>
          <Stepper label={t('tm.risk.amount', { currency })} value={risk} onChange={(v) => setRisk(v.slice(0, 12))} unit={currency} placeholder="10.00"
            onLess={() => setRisk(String(Math.max(0, Math.round((Number(risk) || 0) - 1))))} onMore={() => setRisk(String(Math.round((Number(risk) || 0) + 1)))} />
          <p className="tm-small tm-muted">{t('tm.risk.volume', { volume: volume || '—' })}</p>
          {riskMsg ? <p className="tm-warn" role="status">{riskMsg}</p> : null}
        </>
      ) : (
        <Stepper label={t('ht.volume')} value={volume} onChange={(v) => setVolume(v.slice(0, 6))} unit={t('ht.lots')} onLess={() => bumpVol(-1)} onMore={() => bumpVol(1)} />
      )}
      <Stepper label={t('ht.tp')} help={t('tm.help.tp')} value={tp} onChange={setTp} placeholder={t('ht.notSet')} clearable select={unitPick(tpUnit, setTpUnit, () => setTp(''), t('ht.tp'))}
        hint={tpUnit === 'pips' && tpPrice ? `${tpPrice} · ${est(preview?.ok ? preview.tpMinor : undefined) ?? ''}` : est(preview?.ok ? preview.tpMinor : undefined)}
        onLess={() => bump(tp, setTp, -1, side === 'sell' ? bidP : askP, tpUnit)} onMore={() => bump(tp, setTp, 1, side === 'sell' ? bidP : askP, tpUnit)} />
      <Stepper label={t(form === 'risk' ? 'tm.risk.sl' : 'ht.sl')} help={t('tm.help.sl')} value={sl} onChange={setSl} placeholder={t('ht.notSet')} clearable select={unitPick(slUnit, setSlUnit, () => setSl(''), t('ht.sl'))}
        hint={slUnit === 'pips' && slPrice ? `${slPrice} · ${est(preview?.ok ? preview.slMinor : undefined) ?? ''}` : est(preview?.ok ? preview.slMinor : undefined)}
        onLess={() => bump(sl, setSl, -1, side === 'sell' ? askP : bidP, slUnit)} onMore={() => bump(sl, setSl, 1, side === 'sell' ? askP : bidP, slUnit)} />
      <dl className="tm-facts">
        <div><dt>{t('ht.needMargin')}</dt><dd className="tm-num">{preview?.ok ? money(preview.marginMinor) : '—'}</dd></div>
        <div><dt>{t('ht.freeAfter')}</dt><dd className={`tm-num${preview?.ok && !preview.enough ? ' is-down' : ''}`}>{preview?.ok ? money(preview.freeAfterMinor) : '—'}</dd></div>
      </dl>
      {preview?.ok && !preview.enough ? <p className="tm-warn" role="status">{t('ht.lowMargin')}</p> : null}
      {side && (form !== 'oneClick' || mode === 'pending') ? (
        <div className="tm-go">
          <button type="button" className={`tm-btn tm-btn--${side} tm-btn--lg`} disabled={busy || !tradable || (mode === 'pending' && !kindNow) || (form === 'risk' && (!slPrice || !!riskMsg || riskBusy || centi(volume) === null))} onClick={() => void submit(side)}>
            {mode === 'market' ? t('ht.confirm', { side: sideText(side), volume: volume.trim() })
              : t('ht.place', { kind: kindNow ? t(`ht.kind.${side}_${kindNow}` as MessageKey) : sideText(side), volume: volume.trim() })}
          </button>
          <button type="button" className="tm-btn tm-btn--ghost" onClick={() => setSide(null)}>{t('ht.cancel')}</button>
        </div>
      ) : <p className="tm-muted tm-hint">{t(form === 'oneClick' ? 'tm.form.oneClickHint' : 'ht.pickSide')}</p>}
      <p className="tm-risk">{t(kind === 'real' ? 'term.realNote' : 'term.demoNote')} {t('term.risk')}</p>
    </div>
  );
}

function Stepper({ label, value, onChange, unit, placeholder, clearable, onLess, onMore, help, select, hint }: {
  label: string; value: string; onChange: (v: string) => void; unit?: string; placeholder?: string; clearable?: boolean; onLess: () => void; onMore: () => void;
  help?: string; select?: ReactNode; hint?: string | null;
}) {
  const { t } = useUI();
  return (
    <div className="tm-field">
      <span className="tm-field__top"><label>{label}</label>{help ? <span className="tm-help" role="img" aria-label={help} title={help}>?</span> : null}</span>
      <span className="tm-step">
        <input className="tm-in" inputMode="decimal" autoComplete="off" aria-label={label} value={value} placeholder={placeholder} maxLength={20}
          onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, '').slice(0, 20))} />
        {unit ? <span className="tm-unit">{unit}</span> : null}
        {select ?? null}
        {clearable && value ? <button type="button" className="tm-ib tm-ib--sm" aria-label={t('ht.clear', { what: label })} onClick={() => onChange('')}>×</button> : null}
        <button type="button" className="tm-pm" aria-label={t('ht.less', { what: label })} onClick={onLess}>−</button>
        <button type="button" className="tm-pm" aria-label={t('ht.more', { what: label })} onClick={onMore}>+</button>
      </span>
      {hint ? <span className="tm-field__hint tm-num">{hint}</span> : null}
    </div>
  );
}
