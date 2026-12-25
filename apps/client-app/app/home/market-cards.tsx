'use client';
// "One platform. Every market.": one dealing board for every home page market, laid out the way each market is read.
// Forex: the three most traded pairs as two-way tickets (big figure, pips, spread in pips) beside a rate sheet of the
// other pairs. Crypto: a ledger with the coins' own logos. Stocks: a ledger led by the company. Commodities: gold and
// silver as two-way tickets, energy as a ledger. Indices: one plain line, because there is no index source.
//
// Every number comes from the same shared list the market view above uses (one request every 10 s, no second
// connection and no extra provider calls). The board's shape comes from the fixed market list, so loading, error,
// offline and missing prices never move the layout. "View …" scrolls up to the market view and opens that market.
import { memo, useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { INSTRUMENTS, type Instrument } from '@/lib/public-catalog';
import { useMarketList, useOnScreen, useOnline, CAT_EVENT, type MarketCat, type QuoteRow, type FeedState } from './market-data';
import { MarketMark, prettySymbol, fmt, pct, quoteTime } from './live-markets';
import './markets-board.css';

type Desk = 'forex' | 'crypto' | 'stocks' | 'commodities';
interface Item { inst: Instrument; row: QuoteRow | null }
/** How the board is doing as a whole. */
interface Mode { loading: boolean; failed: boolean; frozen: boolean; offline: boolean }

const TICKETS: Record<'forex' | 'metals', readonly string[]> = { forex: ['EURUSD', 'GBPUSD', 'USDJPY'], metals: ['XAUUSD', 'XAGUSD'] };
const STATE_RANK: readonly FeedState[] = ['live', 'delayed', 'closed', 'unavailable', 'nokey'];
type LedgerKind = 'forex' | 'crypto' | 'stocks' | 'energy';
/** Change bar scale: the smallest of these that holds the desk's biggest move (shown as "±1%" above the bars). */
const STEPS = [0.25, 0.5, 1, 2, 3, 5, 10, 20] as const;
function barScale(items: readonly Item[]): number {
  const m = Math.max(0, ...items.map((it) => Math.abs(it.row?.changePct ?? 0)).filter(Number.isFinite));
  return STEPS.find((s) => s >= m) ?? 20;
}

const loc = (locale: string) => (locale === 'bn' ? 'bn-BD' : 'en-US');
const stateOf = (it: Item): FeedState => it.row?.state ?? 'unavailable';
const isOpen = (s: FeedState) => s === 'live' || s === 'delayed';

/**
 * The state a group of markets shows: the one most of them are in (a tie goes to the less fresh state), and never
 * "Live" while any of them is delayed.
 */
function deskState(items: readonly Item[]): FeedState {
  const n = new Map<FeedState, number>();
  for (const it of items) n.set(stateOf(it), (n.get(stateOf(it)) ?? 0) + 1);
  let best: FeedState = 'unavailable', most = 0;
  for (const s of STATE_RANK) { const c = n.get(s) ?? 0; if (c > 0 && c >= most) { best = s; most = c; } }
  return best === 'live' && n.has('delayed') ? 'delayed' : best;
}
/** What a state reads as on screen: an open market whose prices stopped coming reads "Not updating". */
const shown = (s: FeedState, frozen: boolean): FeedState | 'stale' => (frozen && isOpen(s) ? 'stale' : s);
/** The tag a market gets when its state differs from its desk's pill (a delayed pair on a live desk, and so on). */
function tagOf(state: FeedState, deskSt: FeedState, frozen: boolean, t: (k: MessageKey) => string): { cls: string; label: string } | null {
  const mine = shown(state, frozen);
  if (mine === shown(deskSt, frozen)) return null;
  return mine === 'stale' ? { cls: 'closed', label: t('st.every.stale') } : { cls: mine, label: t(`lm.state.${mine}` as MessageKey) };
}

/* ------------------------------------------------ numbers ------------------------------------------------ */
const nfCache = new Map<string, Intl.NumberFormat>();
function nf(l: string, d: number): Intl.NumberFormat {
  const k = `${l}:${d}`;
  let f = nfCache.get(k);
  if (!f) { f = new Intl.NumberFormat(l, { minimumFractionDigits: d, maximumFractionDigits: d }); nfCache.set(k, f); }
  return f;
}
/** A price split at the decimal sign (locale-safe: Bengali digits and grouping come from Intl, never string slicing). */
function split(v: number, d: number, locale: string): [string, string] {
  let i = '', f = '', after = false;
  for (const p of nf(loc(locale), d).formatToParts(v)) { if (p.type === 'decimal') after = true; if (after) f += p.value; else i += p.value; }
  return [i, f];
}
/** Dealer's split of a forex price: big figure, pips, pipette (1.07819 → 1.07 | 81 | 9; 161.381 → 161. | 38 | 1). */
function pipSplit(v: number, d: number, locale: string): { big: string; pip: string; pt: string } | null {
  if (d !== 5 && d !== 3) return null;
  const [i, f] = split(v, d, locale);
  const sep = f.slice(0, 1), fr = Array.from(f.slice(1));
  if (fr.length !== d) return null;
  return { big: i + sep + fr.slice(0, d - 3).join(''), pip: fr.slice(d - 3, d - 1).join(''), pt: fr.slice(d - 1).join('') };
}
/** A signed percent with a true minus sign. */
const signed = (v: number | null, locale: string) => pct(v, locale).replace('-', '−');
const dirOf = (v: number | null | undefined) => (v === null || v === undefined || v === 0 ? '' : v > 0 ? ' is-up' : ' is-down');

/** A short line flashes under a number when it moves (open markets only; never on first data or while frozen). */
function useTick<T extends HTMLElement>(v: number | null | undefined, on: boolean) {
  const ref = useRef<T>(null);
  const prev = useRef<number | null | undefined>(v);
  useEffect(() => {
    const p = prev.current;
    prev.current = v;
    const el = ref.current;
    if (!el || !on || p === null || p === undefined || v === null || v === undefined || p === v) return;
    el.dataset.tick = v > p ? 'up' : 'down';
    const done = () => { delete el.dataset.tick; };
    el.addEventListener('animationend', done, { once: true });
    return () => el.removeEventListener('animationend', done);
  }, [v, on]);
  return ref;
}

/* ------------------------------------------------- pieces ------------------------------------------------- */
function Ring({ warn = false }: { warn?: boolean }) {
  if (!warn) return <i className="mk-ring" aria-hidden="true" />;
  return (
    <svg className="mk-warn" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M7 3.8v3.9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="7" cy="10.1" r="0.9" fill="currentColor" />
    </svg>
  );
}

function Pill({ state, mode }: { state: FeedState; mode: Mode }) {
  const { t } = useUI();
  if (mode.loading) return <span className="mk-pill mk-pill--sk" aria-hidden="true" />;
  // An open market whose prices stopped coming (offline or the list failing) never keeps saying "Live".
  const stale = shown(state, mode.frozen) === 'stale';
  return (
    <span className={`lm-state lm-state--${stale ? 'closed' : state} mk-pill${mode.failed ? ' is-hidden' : ''}`}>
      <i aria-hidden="true" />{stale ? t('st.every.stale') : t(`lm.state.${state}` as MessageKey)}
    </span>
  );
}

/**
 * One desk: name, count and state; its body; the source and the price time at the foot. The time is shown only
 * where it is exact: every open market live ("Updated"), a live desk that stopped updating, or a closed desk ("Last
 * price"). A delayed desk shows no time, because a delayed price's own time is not always known.
 */
function DeskShell({ cat, count, items, st, mode, children }: { cat: Desk; count: string; items: readonly Item[]; st: FeedState; mode: Mode; children: ReactNode }) {
  const { t, locale } = useUI();
  const newest = items.reduce<number | null>((m, it) => (it.row?.at && (m === null || it.row.at > m) ? it.row.at : m), null);
  const time = newest ? quoteTime(newest, locale) : null;
  const source = items[0]?.inst.src === 'binance' ? 'Binance' : 'SiftingIO';
  let when: ReactNode = null;
  if (mode.loading) when = <span className="mk-when mk-sk" aria-hidden="true">Updated 00:00:00</span>;
  else if (time && st === 'live' && !mode.frozen) when = <span className="mk-when">{t('lm.updated', { time })}</span>;
  else if (time && (st === 'closed' || st === 'live')) when = <span className="mk-when">{t('st.every.lastAt', { time })}</span>;
  return (
    <li className={`mk-desk mk-desk--${cat}`} aria-labelledby={`mk-${cat}`}>
      <div className="mk-head">
        <span className="mk-title"><h3 id={`mk-${cat}`} className="mk-name">{t(`lm.cat.${cat}` as MessageKey)}</h3><span className="mk-count">{count}</span></span>
        <Pill state={st} mode={mode} />
      </div>
      <div className="mk-body">{children}</div>
      <div className="mk-foot"><span>{t('lm.source', { source })}</span>{when}</div>
    </li>
  );
}

function ViewLink({ cat }: { cat: Desk }) {
  const { t } = useUI();
  const open = () => { window.dispatchEvent(new CustomEvent(CAT_EVENT, { detail: cat })); };
  return (
    <li className="mk-go">
      <a className="st-pill mk-go__a" href="#markets" onClick={open}>{t('st.every.view', { market: t(`lm.cat.${cat}` as MessageKey) })}</a>
    </li>
  );
}

/** A change bar centred on zero: a full half bar is `scale` percent; more than that is capped and marked. */
function Bar({ v, scale }: { v: number | null; scale: number }) {
  const m = v === null || !Number.isFinite(v) ? 0 : Math.min(Math.abs(v) / scale, 1);
  return (
    <span className={`mk-b${v === null ? ' is-empty' : ''}`} aria-hidden="true">
      {v ? <span className={`mk-b__f${v > 0 ? ' is-up' : ' is-down'}${Math.abs(v) > scale ? ' is-cap' : ''}`} style={{ '--m': m } as CSSProperties} /> : null}
    </span>
  );
}

/* ----------------------------------------------- ledger rows ----------------------------------------------- */
interface RowProps {
  symbol: string; name: string; cat: MarketCat; digits: number; kind: LedgerKind;
  last: number | null; chg: number | null; state: FeedState; deskSt: FeedState; scale: number; loading: boolean; failed: boolean; frozen: boolean;
}

/** Who the market is, and its state tag when it has one (a coin's tag goes under its name, so it never widens the list). */
function Identity({ symbol, name, cat, kind, tag }: Pick<RowProps, 'symbol' | 'name' | 'cat' | 'kind'> & { tag: ReactNode }) {
  if (kind === 'crypto') {
    const [base, quote] = prettySymbol(symbol, cat).split('/');
    return (
      <>
        <MarketMark symbol={symbol} cat={cat} size={32} />
        <span className="mk-id__t"><span className="mk-id__sym">{base}<span className="mk-id__q">/{quote}</span></span><span className="mk-id__nm">{name.split(' / ')[0]}</span>{tag}</span>
      </>
    );
  }
  if (kind === 'stocks') return <span className="mk-id__t mk-id__t--stock"><span className="mk-id__tick">{symbol}</span><span className="mk-id__nm" title={name}>{name}</span>{tag}</span>;
  if (kind === 'energy') return <><span className="mk-id__lead">{name}</span>{tag}</>;
  return <><span className="mk-id__sym">{prettySymbol(symbol, cat)}</span>{tag}</>;
}

const Row = memo(function Row(p: RowProps) {
  const { t, locale } = useUI();
  const tickRef = useTick<HTMLLIElement>(p.last, !p.loading && !p.frozen && isOpen(p.state));
  const label = t(`lm.state.${p.state}` as MessageKey);
  const noPrice = !p.loading && (p.failed || p.last === null);
  const sym = prettySymbol(p.symbol, p.cat);
  const whole = p.kind === 'forex';
  let i = '', f = '';
  if (p.loading) { i = whole ? '0.'.padEnd(p.digits + 2, '0') : '0'; f = whole ? '' : '.'.padEnd(p.digits + 1, '0'); }
  else if (!noPrice && p.last !== null) {
    if (whole) i = fmt(p.last, p.digits, locale);
    else [i, f] = split(p.last, p.digits, locale);
  }
  // A row whose state differs from its desk's pill says so (a delayed pair on a live desk, a closed coin on a live desk).
  const tg = !p.loading && !noPrice ? tagOf(p.state, p.deskSt, p.frozen, t) : null;
  const tag = tg ? <span className={`mk-tag mk-tag--${tg.cls}`}><i aria-hidden="true" />{tg.label}</span> : null;
  const sr = p.loading ? '' : noPrice ? `${sym}, ${p.failed ? '—' : label}` : `${sym}, ${fmt(p.last, p.digits, locale)}, ${signed(p.chg, locale)}${tg ? `, ${tg.label}` : ''}`;
  return (
    <li className={`mk-row${p.loading ? ' is-sk' : ''}`} ref={tickRef} data-st={p.loading ? undefined : p.state}>
      {sr ? <span className="sr-only">{sr}</span> : null}
      <span className="mk-id" aria-hidden="true"><Identity symbol={p.symbol} name={p.name} cat={p.cat} kind={p.kind} tag={tag} /></span>
      {noPrice && !p.failed ? (
        <span className="mk-na" aria-hidden="true"><Ring />{label}</span>
      ) : (
        <>
          <span className="mk-i num" aria-hidden="true">{p.failed ? '—' : i}</span>
          <span className="mk-f num" aria-hidden="true">{p.failed ? '' : f}</span>
          <span className={`mk-c num${p.loading ? '' : dirOf(p.chg)}`} aria-hidden="true">{p.loading ? '+0.00%' : p.failed ? '—' : signed(p.chg, locale)}</span>
          <Bar v={p.loading || p.failed ? null : p.chg} scale={p.scale} />
        </>
      )}
    </li>
  );
});

function Ledger({ kind, cat, items, deskSt, mode, idHead }: { kind: LedgerKind; cat: Desk; items: readonly Item[]; deskSt: FeedState; mode: Mode; idHead: string }) {
  const { t, locale } = useUI();
  const own = deskState(items.filter((it) => it.row?.last !== null && it.row?.last !== undefined));
  const scale = barScale(items);
  const hasChg = !mode.loading && !mode.failed && items.some((it) => it.row?.changePct !== null && it.row?.changePct !== undefined);
  // The change basis is only known once prices are in (crypto is always 24 hours); it follows this list's own markets.
  const chgHead = kind === 'crypto' ? t('st.every.col.24h') : own === 'closed' ? t('st.every.col.last') : isOpen(own) ? t('st.every.col.day') : t('st.every.col.chg');
  return (
    <div className={`mk-led mk-led--${kind}`} style={{ '--rows': items.length } as CSSProperties}>
      <div className="mk-cols" aria-hidden="true">
        <span className="mk-cols__id">{idHead}</span>
        <span className="mk-cols__px">{kind === 'crypto' ? t('st.every.col.priceUsdt') : t('st.every.col.price')}</span>
        <span className="mk-cols__c">{chgHead}</span>
        <span className={`mk-cols__b num${hasChg ? '' : ' is-hidden'}`}>±{scale.toLocaleString(loc(locale))}%</span>
      </div>
      <ul className="mk-list" aria-label={t(`lm.cat.${cat}` as MessageKey)}>
        {items.map(({ inst, row }) => (
          <Row key={inst.symbol} symbol={inst.symbol} name={inst.name} cat={inst.cat} digits={row?.digits ?? inst.digits} kind={kind}
            last={row?.last ?? null} chg={row?.changePct ?? null} state={row?.state ?? 'unavailable'} deskSt={deskSt} scale={scale}
            loading={mode.loading} failed={mode.failed} frozen={mode.frozen} />
        ))}
        <ViewLink cat={cat} />
      </ul>
    </div>
  );
}

/* ------------------------------------------------- tickets ------------------------------------------------- */
interface TicketProps {
  symbol: string; name: string; cat: MarketCat; digits: number; metal: boolean;
  last: number | null; bid: number | null; ask: number | null; chg: number | null; state: FeedState; deskSt: FeedState; loading: boolean; failed: boolean; frozen: boolean;
}

const Ticket = memo(function Ticket(p: TicketProps) {
  const { t, locale } = useUI();
  const live = !p.loading && !p.frozen && isOpen(p.state);
  const bidRef = useTick<HTMLDivElement>(p.bid, live);
  const askRef = useTick<HTMLDivElement>(p.ask, live);
  const sym = prettySymbol(p.symbol, p.cat);
  const bid = p.failed ? null : p.bid, ask = p.failed ? null : p.ask;
  const twoWay = bid !== null && ask !== null && ask >= bid;
  const pow = 10 ** p.digits;
  let spread = '—';
  if (p.loading) spread = p.metal ? '0.00' : '0.0';
  else if (twoWay && p.metal) spread = fmt(ask - bid, p.digits, locale);
  else if (twoWay) spread = ((Math.round(ask * pow) - Math.round(bid * pow)) / 10).toLocaleString(loc(locale), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const side = (v: number | null, which: 'bid' | 'ask', ref: React.RefObject<HTMLDivElement | null>) => {
    const ps = !p.metal && v !== null ? pipSplit(v, p.digits, locale) : null;
    const lab = <b className={`mk-side__lab mk-side__lab--${which}`}>{t(which === 'bid' ? 'lm.bid' : 'lm.ask')}</b>;
    let body: ReactNode;
    if (p.failed) {
      body = <><span className="mk-side__l">{lab}</span><span className="mk-side__p num"><span className="mk-full is-none">—</span></span></>;
    } else if (p.loading) {
      body = p.metal
        ? <><span className="mk-side__l">{lab}</span><span className="mk-side__p num"><span className="mk-full mk-sk">0,000.00</span></span></>
        : <><span className="mk-side__l">{lab}<span className="mk-big num mk-sk">0.00</span></span><span className="mk-side__p num"><span className="mk-pip mk-sk">00</span><span className="mk-pt">0</span></span></>;
    } else if (ps) {
      body = <><span className="mk-side__l">{lab}<span className="mk-big num">{ps.big}</span></span><span className="mk-side__p num"><span className="mk-pip">{ps.pip}</span><span className="mk-pt">{ps.pt}</span></span></>;
    } else {
      body = <><span className="mk-side__l">{lab}</span><span className="mk-side__p num"><span className="mk-full">{fmt(v, p.digits, locale)}</span></span></>;
    }
    return <div className={`mk-side mk-side--${which}`} ref={ref}>{body}</div>;
  };
  const label = t(`lm.state.${p.state}` as MessageKey);
  // Like a ledger row, a ticket whose state differs from its desk's pill carries its own tag.
  const tg = !p.loading && !p.failed && p.last !== null ? tagOf(p.state, p.deskSt, p.frozen, t) : null;
  let sr = '';
  if (!p.loading) {
    sr = twoWay
      ? `${sym}, ${t('lm.bid')} ${fmt(bid, p.digits, locale)}, ${t('lm.ask')} ${fmt(ask, p.digits, locale)}, ${t('lm.spread')} ${spread}${p.metal ? '' : ` ${t('st.every.pips')}`}, ${signed(p.chg, locale)}`
      : `${sym}, ${p.failed ? '—' : p.last === null ? label : `${fmt(p.last, p.digits, locale)}, ${signed(p.chg, locale)}`}`;
    if (tg) sr += `, ${tg.label}`;
  }
  return (
    <li className={`mk-tkt${p.metal ? ' mk-tkt--metal' : ''}${p.loading ? ' is-sk' : ''}`} data-st={p.loading ? undefined : p.state}>
      {sr ? <span className="sr-only">{sr}</span> : null}
      <div className="mk-tkt__top" aria-hidden="true">
        {p.metal ? null : <MarketMark symbol={p.symbol} cat={p.cat} size={28} />}
        <strong className="mk-tkt__sym">{sym}</strong>
        {p.metal ? <span className="mk-tkt__nm">{p.name}</span> : null}
        {tg ? <span className={`mk-tag mk-tag--${tg.cls}`}><i aria-hidden="true" />{tg.label}</span> : null}
        <span className={`mk-c num${p.loading || p.failed ? '' : dirOf(p.chg)}${p.loading ? ' mk-sk' : ''}`}>{p.loading ? '+0.00%' : p.failed ? '—' : signed(p.chg, locale)}</span>
      </div>
      {p.loading || p.failed || twoWay ? (
        <div className="mk-tkt__ba" aria-hidden="true">
          {side(bid, 'bid', bidRef)}
          <span className="mk-spr"><span className={`num${p.loading ? ' mk-sk' : ''}`}>{spread}</span><small>{p.metal ? t('lm.spread') : t('st.every.pips')}</small></span>
          {side(ask, 'ask', askRef)}
        </div>
      ) : (
        <div className="mk-tkt__one" aria-hidden="true">
          <small>{p.last !== null ? t('st.every.lastOnly') : label}</small>
          <span className={`num${p.last !== null ? '' : ' is-none'}`}>{p.last !== null ? fmt(p.last, p.digits, locale) : '—'}</span>
        </div>
      )}
    </li>
  );
});

function Tickets({ head, items, deskSt, mode, metal }: { head: string; items: readonly Item[]; deskSt: FeedState; mode: Mode; metal: boolean }) {
  const id = `mk-tk-${metal ? 'metals' : 'fx'}`;
  return (
    <div className="mk-tcol">
      <p className="mk-sub" id={id}>{head}</p>
      <ul className="mk-tkts" aria-labelledby={id} style={{ '--n': items.length } as CSSProperties}>
        {items.map(({ inst, row }) => (
          <Ticket key={inst.symbol} symbol={inst.symbol} name={inst.name} cat={inst.cat} digits={row?.digits ?? inst.digits} metal={metal}
            last={row?.last ?? null} bid={row?.bid ?? null} ask={row?.ask ?? null} chg={row?.changePct ?? null} state={row?.state ?? 'unavailable'}
            deskSt={deskSt} loading={mode.loading} failed={mode.failed} frozen={mode.frozen} />
        ))}
      </ul>
    </div>
  );
}

/* -------------------------------------------------- board -------------------------------------------------- */
export function MarketCards() {
  const { t, locale } = useUI();
  const [ref, onScreen] = useOnScreen<HTMLUListElement>();
  const { rows, error } = useMarketList(onScreen);
  const online = useOnline();
  const mode: Mode = useMemo(() => ({
    loading: rows === null && !error && online,
    failed: rows === null && (error || !online),
    frozen: !online || (rows !== null && error),
    offline: !online,
  }), [rows, error, online]);

  // The board's shape is the fixed market list; the latest prices are laid over it by symbol.
  const desks = useMemo(() => {
    const by = new Map((rows ?? []).map((r) => [r.symbol, r]));
    const of = (cat: MarketCat, pick?: (s: string) => boolean) =>
      INSTRUMENTS.filter((i) => i.cat === cat && (!pick || pick(i.symbol))).map((inst): Item => ({ inst, row: by.get(inst.symbol) ?? null }));
    const fxT = new Set(TICKETS.forex), mT = new Set(TICKETS.metals);
    const d = {
      forex: of('forex'), fxTickets: of('forex', (s) => fxT.has(s)), fxSheet: of('forex', (s) => !fxT.has(s)),
      crypto: of('crypto'), stocks: of('stocks'),
      commodities: of('commodities'), metals: of('commodities', (s) => mT.has(s)), energy: of('commodities', (s) => !mT.has(s)),
    };
    // One state per desk: its pill, and the yardstick for every row and ticket tag inside it.
    return { ...d, st: { forex: deskState(d.forex), crypto: deskState(d.crypto), stocks: deskState(d.stocks), commodities: deskState(d.commodities) } };
  }, [rows]);

  const l = loc(locale);
  const n = (v: number) => v.toLocaleString(l);
  const open = (rows ?? []).filter((r) => isOpen(r.state)).length;
  const warn = mode.offline || mode.failed || mode.frozen;
  let msg: ReactNode;
  if (mode.offline) msg = <><Ring warn />{t('lm.offline')}</>;
  else if (mode.failed) msg = <><Ring warn />{t('st.every.err')}</>;
  else if (mode.frozen) msg = <><Ring warn />{t('lm.stale')}</>;
  else if (mode.loading) msg = <><Ring />{t('lm.loading')}</>;
  else msg = <><Ring />{t('st.every.refresh')}</>;

  return (
    <>
      <ul ref={ref} className={`mk st-rise${mode.frozen ? ' is-frozen' : ''}${mode.failed ? ' is-failed' : ''}${mode.loading ? ' is-loading' : ''}`} style={{ '--i': 0 } as CSSProperties}
        aria-label={t('st.every.aria')} aria-busy={mode.loading}>
        <li className="mk-status">
          <p className={`mk-msg${warn ? ' is-warn' : ''}`} role="status">{msg}</p>
          <p className="mk-open">
            {mode.loading ? <span className="mk-sk" aria-hidden="true">00 of 00 markets open</span>
              : rows && !warn ? <><i className={`mk-dot${open > 0 ? ' is-on' : ''}`} aria-hidden="true" />{t('st.every.openCount', { open: n(open), total: n(INSTRUMENTS.length) })}</>
              : null}
          </p>
        </li>

        <DeskShell cat="forex" count={t('st.every.count.forex', { n: n(desks.forex.length) })} items={desks.forex} st={desks.st.forex} mode={mode}>
          <div className="mk-split">
            <Tickets head={t('st.every.head.ba')} items={desks.fxTickets} deskSt={desks.st.forex} mode={mode} metal={false} />
            <Ledger kind="forex" cat="forex" items={desks.fxSheet} deskSt={desks.st.forex} mode={mode} idHead={t('st.every.col.pair')} />
          </div>
        </DeskShell>

        <DeskShell cat="crypto" count={t('st.every.count.crypto', { n: n(desks.crypto.length) })} items={desks.crypto} st={desks.st.crypto} mode={mode}>
          <Ledger kind="crypto" cat="crypto" items={desks.crypto} deskSt={desks.st.crypto} mode={mode} idHead={t('st.every.col.coin')} />
        </DeskShell>

        <DeskShell cat="stocks" count={t('st.every.count.stocks', { n: n(desks.stocks.length) })} items={desks.stocks} st={desks.st.stocks} mode={mode}>
          <Ledger kind="stocks" cat="stocks" items={desks.stocks} deskSt={desks.st.stocks} mode={mode} idHead={t('st.every.col.company')} />
        </DeskShell>

        <DeskShell cat="commodities" count={t('st.every.count', { n: n(desks.commodities.length) })} items={desks.commodities} st={desks.st.commodities} mode={mode}>
          <div className="mk-split">
            <Tickets head={t('st.every.head.metals')} items={desks.metals} deskSt={desks.st.commodities} mode={mode} metal />
            <Ledger kind="energy" cat="commodities" items={desks.energy} deskSt={desks.st.commodities} mode={mode} idHead={t('st.every.head.energy')} />
          </div>
        </DeskShell>

        <li className="mk-idx" aria-labelledby="mk-indices">
          <h3 id="mk-indices" className="mk-name">{t('lm.cat.indices')}</h3>
          <p><Ring />{t('st.every.indices')}</p>
        </li>
        <li className="mk-legal"><p>{t('lm.note')}</p></li>
      </ul>
    </>
  );
}
