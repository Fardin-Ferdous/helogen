'use client';
// Helogen web terminal (owner's brief 2026-12-13: layout of the first reference, colours of the second, Helogen's own
// brand). This file holds the state and the server calls; each screen region is its own component in ./parts.
//
// Safety (CLAUDE.md): the browser never sends a price for a market order (the server fills at its own live price);
// pending orders send only the level the customer chose. Every order has a fresh idempotency key. Every call is checked
// again on the server (session, owner, flags, hours). Only screen preferences (tabs, favourites, frame, drawings,
// saved charts, alerts, settings, theme) are kept in this browser: never tokens or money data, and they are checked
// again when read back.
import { isChartIcon, type ChartIcon } from '@/lib/terminal/chart-icons';
import { isTemplateStore, EMPTY_TEMPLATES, TEMPLATE_KEY, type TemplateStore } from '@/lib/terminal/drawing-templates';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatMoney, useUI, type MessageKey } from '@helogen/ui';
import { typeQuote, pointsText } from '@helogen/trading/contract';
import { openAt, nextChange, holidayAt, closedSpans, isMarketHours, type MarketHours } from '@helogen/trading/hours';
import { PriceChart, tfLabel, DEFAULT_SCALE, makeCrossBus, type ViewAt, type ChartActs, type ChartLine, type ChartEvent, type RawCandle, type ScaleOptions, type CompareSeries, type ChartStudy } from '@/app/_chart/price-chart';
import { applyTick, mergeFresh, prependOlder, isFrame, frameMs } from '@helogen/market/frames';
import { isIndicatorList, type IndicatorId } from '@/lib/indicators';
import { subscribeLivePrices } from '@/lib/live-prices';
import { isStudyList, isStudyFavs, newStudy, legacyStudy, STUDIES_MAX, type Study, type StudyType } from '@/lib/terminal/studies';
import { record, undo as undoH, redo as redoH, EMPTY_HISTORY, STICKERS, type History } from '@/lib/terminal/drawings';
import { cleanName, isShapeMap, shapesOf, newShape, duplicateShape, isFavTools, isShapeKind, SHAPES_PER_SYMBOL, type AnyDrawing, type Shape, type ShapeGroup, type ShapeKind, type Tool } from '@/lib/terminal/shapes';
import { railOf, isRailLast, isCursor, isMagnetMode, isRecentTools, isCollapsed, pushRecent, toolForKey, type Cursor, type MagnetMode, type RailKey } from '@/lib/terminal/tool-menu';
import { TF_MAIN, isTfPins, isChartType, isLayout, layoutShows, isSettings, DEFAULT_SETTINGS, isSavedList, savedName, isAlertList, alertDir, crossed, localId, SAVED_MAX, ALERTS_MAX,
  isScale, isColumns, DEFAULT_COLUMNS, isTimeZone, pendingKindsAt, type TimeZone, type ChartType, type Layout, type ChartSettings, type SavedChart, type PriceAlert, type ColumnPref } from '@/lib/terminal/config';
import { compile, isSavedScripts, type SavedScript } from '@/lib/terminal/script';
import { TerminalHeader, type AccountChoice, type TerminalNotice } from './parts/terminal-header';
import type { TopUpSource } from './parts/top-up';
import { InstrumentTabs, PairIcon, splitSymbol } from './parts/instrument-tabs';
import { DepositModal, CompareModal, TableModal, ChartSettingsModal, COMPARE_MAX, COMPARE_COLORS } from './parts/dialogs';
import { CodePanel } from './parts/code-panel';
import { LegendMenu, ScaleMenu } from './parts/chart-menus';
import { GlobalSidebar, type SidePanel } from './parts/global-sidebar';
import { ChartControlToolbar } from './parts/chart-control-toolbar';
import { ChartDrawingToolbar } from './parts/chart-drawing-toolbar';
import { ShapeBar, ShapeMenu, ShapeSettings } from './parts/shape-bar';
import { ChartMenu, TimeMenu, ObjectTree } from './parts/chart-context';
import { LayoutsDialog, LayoutNameDialog } from './parts/layouts-dialog';
import { FavBar, FAV_BAR_START, isFavBarAt, type FavBarAt } from './parts/fav-bar';
import { ReplayBar, type JumpHow } from './parts/replay-bar';
import { barsUpTo, replayStep } from '@/lib/terminal/replay';
import { copyName, isLayoutSort, type LayoutSort } from '@/lib/terminal/layout-list';
import { GridCell } from './parts/grid-cell';
import { SymbolSearchModal, IntervalBox } from './parts/symbol-search';
import { opensInterval } from '@/lib/terminal/interval';
import { DEFAULT_STYLE, DEFAULT_RIGHT_BARS, DEFAULT_START_BARS, isChartStyle, styleVars, paintKey, shownDigits, type ChartStyle } from '@/lib/terminal/chart-style';
import { isChartPrefs, isLayoutId, isSavedLayout, freeName, DEFAULT_SYNC, GRIDS, gridCount, isGridId, isSync, isChartState, type SavedLayout, type LayoutData, type ChartPrefs, type ChartState, type GridId, type SyncOpts } from '@/lib/terminal/workspace';
import { IndicatorsDialog, StudySettings } from './parts/indicators-dialog';
import { MarketInfoPanel, type MarketState } from './parts/market-info-panel';
import { OrderForm, toPoints, spreadNumber, newKey, isForm, isVolumeText, type Side, type Form } from './parts/order-form';
import { FormNotice, type NoticeKind } from './parts/one-click-notice';
import { BottomTradingPanel, type BottomTab, type ClosedView, type PendingView, type PositionView } from './parts/bottom-trading-panel';
import { AccountStatistics } from './parts/account-statistics';
import { InstrumentsPanel, CalendarPanel, AlertsPanel, InfoPanel, SettingsPanel, type Quote, type CalEvent } from './parts/side-panels';
import { Icon, I } from './parts/icons';
import { chartPng, download } from './parts/screenshot';

export type { AccountChoice } from './parts/terminal-header';
/** Terminal features switched in the staff panel (Trader section). */
export interface TerminalFeatures {
  alerts: boolean; calendar: boolean; replay: boolean; screenshot: boolean; share: boolean; layouts: boolean; multiChart: boolean; lightTheme: boolean; sessions: boolean;
  compare: boolean; scripts: boolean; signals: boolean; quickTrade: boolean; topUp: boolean; drawings: boolean; indicators: boolean;
}

/** Bid/ask decimal strings reshaped by the account type's spread (server rule: typeQuote). */
function accountQuote(q: Quote, pct: number): Quote {
  const d = (q.bid.split('.')[1] ?? '').length;
  if ((q.ask.split('.')[1] ?? '').length !== d) return q;
  const bid = Number(q.bid.replace('.', '')), ask = Number(q.ask.replace('.', ''));
  if (!Number.isSafeInteger(bid) || !Number.isSafeInteger(ask)) return q;
  const t = typeQuote({ bidPoints: bid, askPoints: ask }, pct);
  return { ...q, bid: pointsText(t.bidPoints, d), ask: pointsText(t.askPoints, d) };
}
interface Prices { status: 'live' | 'stale' | 'down'; quotes: Quote[]; tradingPaused?: boolean }
interface Summary { kind: 'real' | 'demo'; currency: string; leverage: number; balanceMinor: string; equityMinor: string; marginMinor: string; freeMarginMinor: string; marginLevelBp: number | null; marginCall: boolean; priced: boolean; positions: PositionView[] }
type Note = { tone: 'ok' | 'error'; text: string; id: number };

const digitsOf = (q: Quote) => q.digits ?? (q.bid.split('.')[1] ?? '').length;
const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 40 && v.every((x) => typeof x === 'string' && /^[A-Z0-9.]{3,16}$/.test(x));
/** First tabs for a new customer (owner's screenshot): mixed crypto and forex. */
const DEFAULT_TABS = ['ETHUSD', 'ETHBTC', 'BTCUSD', 'BTCUSDT', 'EURUSD'] as const;
const quoteCcy = (s: string) => splitSymbol(s)?.quote ?? '';
const isTheme = (v: unknown): v is 'dark' | 'light' => v === 'dark' || v === 'light';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isVolDraft = (v: unknown): v is string => typeof v === 'string' && v.length <= 6 && /^[0-9.]*$/.test(v);
const isLayoutIdOrNone = (v: unknown): v is string => v === '' || isLayoutId(v);
const isCellList = (v: unknown): v is ChartState[] => Array.isArray(v) && v.length <= 16 && v.every(isChartState);
const isCellIdx = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 16;
const NO_SHAPES: Shape[] = [];
const NO_LINES: never[] = [];
const NO_STUDIES: never[] = [];
const isSticker = (v: unknown): v is string => (STICKERS as readonly unknown[]).includes(v);
/** Currencies in a symbol ("EURUSD" → EUR, USD) for calendar marks. */
const currenciesOf = (s: string) => (/^[A-Z]{6}$/.test(s) ? [s.slice(0, 3), s.slice(3)] : s.endsWith('USDT') || s.endsWith('USD') ? ['USD'] : []);

function useStored<T>(key: string, fallback: T, ok: (v: unknown) => v is T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(fallback);
  useEffect(() => {
    try { const raw = window.localStorage.getItem(key); if (raw) { const p: unknown = JSON.parse(raw); if (ok(p)) setV(p); } } catch { /* private mode: defaults */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback((n: T) => { setV(n); try { window.localStorage.setItem(key, JSON.stringify(n)); } catch { /* ignore */ } }, [key]);
  return [v, set];
}

export function HelogenTrade({ accountId, accounts, pendingOn = true, startSymbol = null, features, notices = [], email = '', avatarSrc = null, topUp = null, demoHref = null }: {
  accountId: string; accounts: AccountChoice[]; pendingOn?: boolean; startSymbol?: string | null; features: TerminalFeatures;
  notices?: TerminalNotice[]; email?: string; avatarSrc?: string | null;
  /** Real account: the customer's same-currency wallet for Top Up (null = none). */
  topUp?: TopUpSource | null;
  /** The customer's demo account page (demo top-up). */
  demoHref?: string | null;
}) {
  const { t, locale } = useUI();
  const base = `/api/terminal/${encodeURIComponent(accountId)}`;
  const me = accounts.find((a) => a.id === accountId);

  // ---------- server data ----------
  const [sum, setSum] = useState<Summary | null>(null);
  const [closed, setClosed] = useState<ClosedView[]>([]);
  const [pending, setPending] = useState<PendingView[]>([]);
  const [prices, setPrices] = useState<Prices | null>(null);
  const [load, setLoad] = useState<'loading' | 'ok' | 'error' | 'offline'>('loading');
  // Bars of the shown market and frame, oldest first, in points. `more`: older history can still be loaded.
  const [raw, setRaw] = useState<{ symbol: string; digits: number; tf: number; candles: RawCandle[]; more: boolean } | null>(null);
  const [older, setOlder] = useState(false);
  const dirs = useRef(new Map<string, { bid: string; dir: 'up' | 'down' | null }>());

  // ---------- preferences (this browser only) ----------
  const [tabs, setTabs] = useStored<string[]>('tm_tabs', [], isStrList); // new key (2026-12-14): everyone starts once from the reference's tabs
  const [favs, setFavs] = useStored<string[]>('ht_favs', [], isStrList);
  const [tf, setTf] = useStored<number>('ht_tf', 1, isFrame);
  const [tfPins, setTfPins] = useStored<number[]>('tm_tfpins', [...TF_MAIN], isTfPins);
  const [ctype, setCtype] = useStored<ChartType>('ht_type', 'candles', isChartType);
  const [drawMap, setDrawMap] = useStored<Record<string, AnyDrawing[]>>('ht_draw', {}, isShapeMap);
  const [favTools, setFavTools] = useStored<ShapeKind[]>('tm_favtools', [], isFavTools);
  const [favBarOn, setFavBarOn] = useStored<boolean>('tm_favbar', true, (v): v is boolean => typeof v === 'boolean');
  const [favBarAt, setFavBarAt] = useStored<FavBarAt>('tm_favbar_at', FAV_BAR_START, isFavBarAt);
  const [toolLast, setToolLast] = useStored<Partial<Record<RailKey, ShapeKind>>>('tm_toollast2', {}, isRailLast);
  const [cursor, setCursor] = useStored<Cursor>('tm_cursor', 'cross', isCursor);
  const [recentTools, setRecentTools] = useStored<ShapeKind[]>('tm_recenttools', [], isRecentTools);
  const [toolsShut, setToolsShut] = useStored<ShapeGroup[]>('tm_toolshut', [], isCollapsed);
  const [hideInd, setHideInd] = useStored<boolean>('tm_hideind', false, isBool);
  const [hidePos, setHidePos] = useStored<boolean>('tm_hidepos', false, isBool);
  const [keepDraw, setKeepDraw] = useStored<boolean>('tm_keepdraw', false, isBool);
  const [lockAll, setLockAll] = useStored<boolean>('tm_lockdraw', false, isBool);
  const [hideAll, setHideAll] = useStored<boolean>('tm_hidedraw', false, isBool);
  const [inds, setInds] = useStored<IndicatorId[]>('ht_ind', [], isIndicatorList);
  const [studyList, setStudyList] = useStored<Study[]>('tm_ind2', [], isStudyList);
  const [studyFavs, setStudyFavs] = useStored<StudyType[]>('tm_indfav', [], isStudyFavs);
  const [layout] = useStored<Layout>('tm_layout', 'full', isLayout); // read only: the Layout menu was removed (owner, 2026-12-14); the chevron shows or hides the order panel
  const [settings, setSettings] = useStored<ChartSettings>('tm_settings', DEFAULT_SETTINGS, isSettings);
  const [cstyle, setCstyle] = useStored<ChartStyle>('tm_style', DEFAULT_STYLE, isChartStyle);
  const [saved, setSaved] = useStored<SavedChart[]>('tm_saved', [], isSavedList);
  const [alerts, setAlerts] = useStored<PriceAlert[]>('tm_alerts', [], isAlertList);
  const [themePref, setTheme] = useStored<'dark' | 'light'>('tm_theme', 'dark', isTheme);
  const [folded, setFolded] = useStored<boolean>('tm_drawfold', false, isBool);
  const [magnet, setMagnet] = useStored<boolean>('tm_magnet', false, isBool);
  const [magnetMode, setMagnetMode] = useStored<MagnetMode>('tm_magmode', 'weak', isMagnetMode);
  const [snapInd, setSnapInd] = useStored<boolean>('tm_snapind', false, isBool);
  const [sticker, setSticker] = useStored<string>('tm_sticker', '👍', isSticker);
  const [chartIcon, setChartIcon] = useStored<ChartIcon>('tm_chicon', 'star', isChartIcon);
  const [autoTick, setAutoTick] = useState(0);
  const [drawTpl, setDrawTpl] = useStored<TemplateStore>(TEMPLATE_KEY, EMPTY_TEMPLATES, isTemplateStore);
  const [scale, setScale] = useStored<ScaleOptions>('tm_scale', DEFAULT_SCALE, isScale);
  const [columns, setColumns] = useStored<ColumnPref[]>('tm_cols', DEFAULT_COLUMNS, isColumns);
  const [scripts, setScripts] = useStored<SavedScript[]>('tm_scripts', [], isSavedScripts);
  const [onChart, setOnChart] = useStored<SavedScript[]>('tm_studies', [], isSavedScripts);
  const [cmpList, setCmpList] = useStored<string[]>('tm_cmp', [], isStrList);
  const [hideBal, setHideBal] = useStored<boolean>('tm_hidebal', false, isBool);
  // Order form kind and volume (owner, 2026-12-14): kept when the order panel hides and after a reload.
  const [orderForm, setOrderForm] = useStored<Form>('tm_form', 'regular', isForm);
  const [orderVol, setOrderVol] = useStored<string>('tm_vol', '0.01', isVolDraft);
  // "One-click Trading mode" risk notice: shown when switching to one-click, unless "Don't show again" was ticked.
  const [oneClickOk, setOneClickOk] = useStored<boolean>('tm_1click_ok', false, isBool);
  const [riskOk, setRiskOk] = useStored<boolean>('tm_risk_ok', false, isBool);
  const [askForm, setAskForm] = useState<NoticeKind | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);
  const quickLock = useRef(false);
  const [tzPref, setTzPref] = useStored<TimeZone>('tm_tz', 'local', isTimeZone);
  const [breaks, setBreaks] = useStored<boolean>('tm_breaks', false, isBool);
  // Saved layouts and pins on the server (features.layouts); null while loading.
  const [layouts, setLayouts] = useState<SavedLayout[] | null>(null);
  const [activeLayout, setActiveLayout] = useStored<string>('tm_layid', '', isLayoutIdOrNone);
  // Layout saving like the reference: name dialogs, the Layouts list order, and what was last saved or opened (Save
  // layout in the menu is off while nothing changed since).
  const [nameDlg, setNameDlg] = useState<null | 'new' | 'copy' | 'rename'>(null);
  const [laySort, setLaySort] = useStored<LayoutSort>('tm_laysort', 'dateDesc', isLayoutSort);
  const [savedSig, setSavedSig] = useState('');
  const [layBusy, setLayBusy] = useState(false);
  const [prefsReady, setPrefsReady] = useState(false);
  // Multi-chart grid (features.multiChart): the chart in focus is the full chart below; the others are GridCells.
  const [gridStored, setGridId] = useStored<GridId>('tm_grid', '1', isGridId);
  const [sync, setSync] = useStored<SyncOpts>('tm_sync', DEFAULT_SYNC, isSync);
  const [cells, setCells] = useStored<ChartState[]>('tm_cells', [], isCellList);
  const [idxStored, setActiveIdx] = useStored<number>('tm_cellidx', 0, isCellIdx);
  const crossBus = useMemo(() => makeCrossBus(), []);
  const [viewAt, setViewAt] = useState<ViewAt | null>(null);
  const [chartMenu, setChartMenu] = useState<{ x: number; y: number; price: number; t: number; acts: ChartActs } | null>(null);
  const [timeMenu, setTimeMenu] = useState<{ x: number; y: number; acts: ChartActs } | null>(null);
  const theme = features.lightTheme ? themePref : 'dark';

  const [symbol, setSymbol] = useState('');
  const symRef = useRef('');
  const tfRef = useRef(tf);
  const [tool, setTool] = useState<Tool>('cross');
  const [side, setSide] = useState<SidePanel | null>(null);
  const [panelOn, setPanelOn] = useState(true);
  const [bottom, setBottom] = useState<BottomTab>('open');
  const [bottomOpen, setBottomOpen] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  // Bar replay: the chart ends at endT (null: real time); while picking, a click on a bar sets it. Kept by time, so it
  // stays on the same moment when the timeframe changes.
  const [replay, setReplay] = useState<{ endT: number | null; playing: boolean; picking: boolean } | null>(null);
  const [replayBusy, setReplayBusy] = useState(false);
  const [full, setFull] = useState(false);
  const [hoursMap, setHoursMap] = useState<Record<string, MarketHours>>({});
  const [cal, setCal] = useState<{ state: 'loading' | 'ok' | 'error'; items: CalEvent[] }>({ state: 'loading', items: [] });
  const [now, setNow] = useState(() => Date.now());
  const histRef = useRef(new Map<string, History<Shape>>());
  const [selShape, setSelShape] = useState<string | null>(null);
  const [shapeMenu, setShapeMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [shapeSet, setShapeSet] = useState<string | null>(null);
  const [, setHistTick] = useState(0);
  const chartRef = useRef<HTMLElement>(null);
  const [modal, setModal] = useState<null | 'deposit' | 'compare' | 'table' | 'chartset' | 'indicators' | 'tree' | 'layouts' | 'symbol'>(null);
  // Change interval box: the text it opens with (a digit typed on the chart, or the current frame), null = closed.
  const [ivl, setIvl] = useState<string | null>(null);
  const [studySet, setStudySet] = useState<string | null>(null);
  // The old five-item indicator menu moves into the new list once, with the same settings.
  useEffect(() => { if (inds.length) { if (!studyList.length) setStudyList(inds.map(legacyStudy)); setInds([]); } }, [inds, studyList.length, setStudyList, setInds]);
  const onStudy = (id: string, action: 'hide' | 'settings' | 'remove') => {
    if (action === 'remove') setStudyList(studyList.filter((x) => x.id !== id));
    else if (action === 'hide') setStudyList(studyList.map((x) => (x.id === id ? { ...x, hidden: !x.hidden } : x)));
    else setStudySet(id);
  };
  const [hideSeries, setHideSeries] = useState(false);
  const [seriesTop, setSeriesTop] = useState(false);
  const [scaleOpen, setScaleOpen] = useState(false);
  const [quickPick, setQuickPick] = useState<{ side: Side; n: number; price?: string } | null>(null);
  const [cmpBars, setCmpBars] = useState<Record<string, { t: number; c: number }[]>>({});
  const [signals, setSignals] = useState<{ id: string; direction: string; title: string; entry: string | null; targets: string[]; stop: string | null }[]>([]);

  // A stored layout sets the panels once it is read back.
  const layoutSeen = useRef(false);
  useEffect(() => {
    if (layoutSeen.current) return;
    layoutSeen.current = true;
    const s = layoutShows(layout);
    setPanelOn(s.panel); setBottomOpen(false);
  }, [layout]);

  // A digit typed on the chart (nothing else focused for typing, no dialog open) opens Change interval with it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !opensInterval(e.key) || modal || ivl !== null) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      if (document.querySelector('.tm-modal, [role="dialog"]')) return;
      e.preventDefault();
      setIvl(e.key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, ivl]);

  const say = useCallback((tone: Note['tone'], text: string) => {
    const id = Date.now() + Math.random();
    setNotes((n) => [...n.slice(-2), { tone, text, id }]);
    window.setTimeout(() => setNotes((n) => n.filter((x) => x.id !== id)), tone === 'ok' ? 4_000 : 7_000);
  }, []);

  // Chart bars (owner's brief 2026-12-14): the newest 600 bars of the frame on opening, older pages while scrolling
  // back (loadOlder), the newest 60 again every 20 s to correct the forming bars, and every live price in between
  // updates the newest bar in place (no reload, no rebuild).
  const rawRef = useRef(raw);
  useEffect(() => { rawRef.current = raw; }, [raw]);
  type HistAnswer = { symbol: string; digits: number; tf: number; candles: RawCandle[]; more: boolean };
  const getHist = useCallback(async (sym: string, frame: number, before: number | null, limit: number): Promise<HistAnswer | null> => {
    const q = `symbol=${encodeURIComponent(sym)}&tf=${frame}&limit=${limit}${before === null ? '' : `&before=${before}`}`;
    const r = await fetch(`/api/prices/history?${q}`, { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
    if (r?.status === 401) { window.location.assign('/login'); return null; }
    if (!r?.ok) return null;
    const got = (await r.json().catch(() => null)) as HistAnswer | null;
    return got && Array.isArray(got.candles) && got.tf === frame ? got : null;
  }, []);
  const fetchCandles = useCallback(async (sym: string, tail = false) => {
    const frame = tfRef.current;
    const have = rawRef.current;
    const keep = tail && have?.symbol === sym && have.tf === frame && have.candles.length > 0;
    const got = await getHist(sym, frame, null, keep ? 60 : 600);
    if (!got || symRef.current !== sym || tfRef.current !== frame) return;
    setRaw((r) => (keep && r && r.symbol === sym && r.tf === frame
      ? { ...r, digits: got.digits, candles: mergeFresh(r.candles, got.candles) }
      : { symbol: sym, digits: got.digits, tf: frame, candles: got.candles, more: got.more }));
  }, [getHist]);
  const olderRef = useRef(false);
  const olderFail = useRef(0);
  const olderKey = useRef('');
  const loadOlder = useCallback(async () => {
    const have = rawRef.current;
    if (olderRef.current || !have || !have.more || !have.candles.length || Date.now() - olderFail.current < 10_000) return;
    const key = `${have.symbol}|${have.tf}|${have.candles[0]!.t}`;
    if (olderKey.current === key) return; // this page is already in (the screen has not caught up yet)
    olderRef.current = true; setOlder(true);
    try {
      const got = await getHist(have.symbol, have.tf, have.candles[0]!.t, 500);
      if (!got) { olderFail.current = Date.now(); return; } // service busy or down: try again in 10 s
      olderKey.current = key;
      setRaw((r) => (r && r.symbol === have.symbol && r.tf === have.tf
        ? { ...r, candles: prependOlder(got.candles, r.candles), more: got.more && got.candles.length > 0 } : r));
    } finally { olderRef.current = false; setOlder(false); }
  }, [getHist]);

  // Prices: pushed by the server on every change (lib/live-prices.ts), shaped by this account type's spread. They wait
  // until the account (and so its spread) is known, so a price is never shown with the wrong spread.
  const pctRef = useRef<number | null>(null);
  const lastPr = useRef<Prices | null>(null);
  const applyPrices = useCallback((src: Prices) => {
    lastPr.current = src;
    const pct = pctRef.current;
    if (pct === null) return;
    const pr: Prices = { ...src, quotes: pct !== 100 ? (src.quotes ?? []).map((q) => accountQuote(q, pct)) : (src.quotes ?? []) };
    for (const q of pr.quotes) {
      const prev = dirs.current.get(q.symbol);
      if (!prev) dirs.current.set(q.symbol, { bid: q.bid, dir: null });
      else if (prev.bid !== q.bid) dirs.current.set(q.symbol, { bid: q.bid, dir: Number(q.bid) > Number(prev.bid) ? 'up' : 'down' });
    }
    setPrices(pr);
    // The newest bar follows every live price (customer bid of this account) between the 20-second corrections.
    const live = pr.quotes.find((q) => q.symbol === symRef.current);
    if (live && !live.stale) {
      setRaw((r) => {
        if (!r || r.symbol !== live.symbol) return r;
        const pts = toPoints(live.bid, r.digits);
        const next = pts === null ? null : applyTick(r.candles, r.tf, typeof live.ts === 'number' ? live.ts : Date.now(), pts);
        return next ? { ...r, candles: next } : r;
      });
    }
  }, []);
  useEffect(() => subscribeLivePrices<Prices>({
    onSnap: applyPrices,
    // A broken line: every price shown is marked old at once (never shown as live, never tradable).
    onBroken: () => setPrices((old) => (old ? { ...old, status: 'stale', quotes: old.quotes.map((q) => ({ ...q, stale: true })) } : old)),
    onSignedOut: () => window.location.assign('/login'),
  }), [applyPrices]);

  // The account (balance, trades, orders) every 1.5 s.
  const refresh = useCallback(async () => {
    try {
      const a = await fetch(base, { cache: 'no-store', credentials: 'same-origin' });
      if (a.status === 401) { window.location.assign('/login'); return; }
      if (!a.ok) { setLoad('error'); return; }
      const body = (await a.json()) as { summary: Summary; closed: ClosedView[]; pending?: PendingView[]; spreadPercent?: number };
      const pct = typeof body.spreadPercent === 'number' ? body.spreadPercent : 100;
      const first = pctRef.current !== pct;
      pctRef.current = pct;
      setSum(body.summary); setClosed(body.closed); setPending(body.pending ?? []);
      setLoad('ok');
      if (first && lastPr.current) applyPrices(lastPr.current);
    } catch {
      setLoad(navigator.onLine ? 'error' : 'offline');
    }
  }, [base, applyPrices]);
  useEffect(() => {
    const id = window.setInterval(() => { if (!document.hidden && symRef.current) void fetchCandles(symRef.current, true); }, 20_000);
    return () => window.clearInterval(id);
  }, [fetchCandles]);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      timer = null;
      if (!document.hidden) await refresh();
      if (alive) timer = setTimeout(tick, 1_500);
    };
    void tick();
    const onVis = () => { if (!document.hidden) void refresh(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  }, [refresh]);
  // Clock for "opens in …" and the session shading edge.
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 20_000); return () => window.clearInterval(id); }, []);

  const quotes = useMemo(() => (prices?.quotes ?? []).filter((q) => q.trade !== 'paused'), [prices]);
  const qOf = useCallback((s: string) => quotes.find((q) => q.symbol === s), [quotes]);
  // First symbol: the market asked for (?symbol=), else the first saved tab still offered, else the first symbol.
  useEffect(() => {
    if (symbol || !quotes.length) return;
    if (startSymbol && qOf(startSymbol)) {
      setSymbol(startSymbol);
      const b = tabs.length ? tabs : quotes.slice(0, 4).map((q) => q.symbol);
      setTabs(b.includes(startSymbol) ? b : [...b, startSymbol].slice(-10));
      return;
    }
    // New customers start with the reference's tabs (those the staff offer), filled up to five from the list.
    const start = tabs.length ? tabs : [...new Set([...DEFAULT_TABS.filter((s) => qOf(s)), ...quotes.map((q) => q.symbol)])].slice(0, 5);
    const first = start.find((s) => qOf(s)) ?? quotes[0]!.symbol;
    setSymbol(first);
    if (!tabs.length) setTabs(start);
  }, [symbol, quotes, tabs, qOf, setTabs, startSymbol]);
  useEffect(() => {
    symRef.current = symbol;
    setRaw((r) => (r && r.symbol === symbol && r.tf === tfRef.current ? r : null));
    setReplay(null);
    if (symbol) void fetchCandles(symbol);
  }, [symbol, fetchCandles]);
  useEffect(() => {
    tfRef.current = tf;
    setRaw((r) => (r && r.tf === tf ? r : null));
    setReplay((r) => (r ? { ...r, playing: false } : r));
    if (symRef.current) void fetchCandles(symRef.current);
  }, [tf, fetchCandles]);

  // ---------- trading hours (tabs, panel, shading) ----------
  const tabList = useMemo(() => tabs.filter((s) => qOf(s)), [tabs, qOf]);
  const hoursFor = useMemo(() => [...new Set([symbol, ...tabList].filter(Boolean))].join(','), [symbol, tabList]);
  useEffect(() => {
    let alive = true;
    const loadAll = async () => {
      const list = hoursFor.split(',').filter(Boolean);
      const got: Record<string, MarketHours> = {};
      await Promise.all(list.map(async (s) => {
        const r = await fetch(`/api/market-hours?symbol=${encodeURIComponent(s)}`, { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
        if (!r?.ok) return;
        const b = (await r.json().catch(() => null)) as { hours?: unknown } | null;
        if (b && isMarketHours(b.hours)) got[s] = b.hours;
      }));
      if (alive) setHoursMap((m) => ({ ...m, ...got }));
    };
    void loadAll();
    const id = window.setInterval(() => { if (!document.hidden) void loadAll(); }, 120_000);
    return () => { alive = false; window.clearInterval(id); };
  }, [hoursFor]);
  const statusOf = useCallback((s: string): 'open' | 'closed' | 'unknown' => {
    const h = hoursMap[s];
    return h ? (openAt(h, now) ? 'open' : 'closed') : 'unknown';
  }, [hoursMap, now]);
  const hours = hoursMap[symbol] ?? null;
  const marketState: MarketState = !hours || openAt(hours, now) ? { open: true }
    : { open: false, holiday: holidayAt(hours, now)?.name ?? null, nextOpen: nextChange(hours, now), since: closedSpans(hours, now - 4 * 86_400_000, now).at(-1)?.[0] ?? null, now };

  // ---------- economic calendar (panel and marks) ----------
  const calOn = features.calendar && (side === 'calendar' || settings.events);
  const loadCal = useCallback(async () => {
    const r = await fetch('/api/terminal-calendar?period=today', { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
    if (!r?.ok) { setCal((c) => ({ ...c, state: 'error' })); return; }
    const b = (await r.json().catch(() => null)) as { items?: CalEvent[] } | null;
    setCal({ state: 'ok', items: Array.isArray(b?.items) ? b.items.slice(0, 120) : [] });
  }, []);
  useEffect(() => {
    if (!calOn) return;
    void loadCal();
    const id = window.setInterval(() => { if (!document.hidden) void loadCal(); }, 300_000);
    return () => window.clearInterval(id);
  }, [calOn, loadCal]);

  const quote = qOf(symbol);
  const digits = quote ? digitsOf(quote) : 2;
  const bidP = quote ? toPoints(quote.bid, digits) : null;
  const askP = quote ? toPoints(quote.ask, digits) : null;
  const cur = sum?.currency ?? me?.currency ?? 'USD';
  const money = (minor: string | bigint, sign = false) => formatMoney(BigInt(minor), cur, { locale, sign: sign ? 'always' : 'auto' });
  const paused = Boolean(prices?.tradingPaused || quote?.trade === 'close_only');
  const tradable = Boolean(quote && !quote.stale && !paused && marketState.open);
  const spreadTxt = quote ? spreadNumber(quote.bid, quote.ask, digits) : null;

  // ---------- compare lines (⊕ Compare symbol): closes of up to three other markets, refreshed every 15 s ----------
  const cmpOn = features.compare ? cmpList.filter((s) => s !== symbol && qOf(s)).slice(0, COMPARE_MAX) : [];
  const cmpKey = cmpOn.join(',');
  useEffect(() => {
    const list = cmpKey ? cmpKey.split(',') : [];
    if (!list.length) return;
    let alive = true;
    const get = async () => {
      const got: Record<string, { t: number; c: number }[]> = {};
      await Promise.all(list.map(async (sym) => {
        const b = await getHist(sym, tf, null, 1_000);
        if (!b) return;
        const k = 10 ** b.digits;
        got[sym] = b.candles.map((c) => ({ t: c.t, c: c.c / k }));
      }));
      if (alive) setCmpBars((m) => ({ ...m, ...got }));
    };
    void get();
    const id = window.setInterval(() => { if (!document.hidden) void get(); }, 15_000);
    return () => { alive = false; window.clearInterval(id); };
  }, [cmpKey, tf, getHist]);
  const compareSeries: CompareSeries[] = cmpOn.map((s, i) => ({ symbol: s, color: COMPARE_COLORS[i % COMPARE_COLORS.length]!, bars: cmpBars[s] ?? [] })).filter((c) => c.bars.length);
  const addCompare = (s: string) => { if (!cmpList.includes(s)) setCmpList([...cmpList.filter((x) => x !== symbol), s].slice(-COMPARE_MAX)); };
  const removeCompare = (s: string) => setCmpList(cmpList.filter((x) => x !== s));

  // ---------- Helogen Scripts on the chart (compiled again when read back: nothing stored runs unchecked) ----------
  const studies: ChartStudy[] = useMemo(() => (features.scripts ? onChart.flatMap((sc) => { const c = compile(sc.code); return c.ok ? [{ id: sc.id, name: sc.name, prog: c.prog }] : []; }) : []), [onChart, features.scripts]);

  // ---------- analyst signals (Settings → Show on chart → Signals) ----------
  const sigOn = features.signals && settings.signals;
  useEffect(() => {
    if (!sigOn || !symbol) { setSignals([]); return; }
    let alive = true;
    void (async () => {
      const r = await fetch(`/api/terminal-signals?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
      const b = r?.ok ? ((await r.json().catch(() => null)) as { items?: typeof signals } | null) : null;
      if (alive) setSignals(Array.isArray(b?.items) ? b.items.slice(0, 3) : []);
    })();
    return () => { alive = false; };
  }, [sigOn, symbol]);

  // ---------- chart menus: copy, paste, scale keys ----------
  // An old price is never shown as a price (owner, 2026-12-14): the boxes show a dash until the feed is live again.
  const freshQ = quote && !quote.stale ? quote : null;
  const lastPrice = freshQ?.bid ?? null;
  const copyPrice = async () => {
    if (!lastPrice) return;
    try { await navigator.clipboard.writeText(lastPrice); say('ok', t('tm.leg.copied', { price: lastPrice })); } catch { say('error', t('tm.code.copyFail')); }
  };
  const pasteText = (text: string) => {
    const v = text.trim().slice(0, 40);
    const n = Number(v.replace(/,/g, ''));
    if (features.drawings && /^\d{1,9}([.,]\d{1,8})?$/.test(v) && Number.isFinite(n) && n > 0) { setDrawings([...drawings, newShape('hline', [{ t: 1, p: n }], localId())]); say('ok', t('tm.leg.pastedLine', { price: v })); return; }
    const sym = v.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (sym && qOf(sym)) { pick(sym); return; }
    say('error', t('tm.leg.pasteBad'));
  };
  const paste = async () => {
    try { pasteText(await navigator.clipboard.readText()); } catch { say('error', t('tm.leg.pasteNo')); }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'i') { e.preventDefault(); setScale({ ...scale, invert: !scale.invert }); }
      if (k === 'p') { e.preventDefault(); setScale({ ...scale, mode: scale.mode === 'percent' ? 'regular' : 'percent' }); }
      if (k === 'l') { e.preventDefault(); setScale({ ...scale, mode: scale.mode === 'log' ? 'regular' : 'log' }); }
    };
    const onPaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const at = document.activeElement;
      if (at && at !== document.body && !chartRef.current?.contains(at)) return; // only when the chart (or nothing) has focus
      const text = e.clipboardData?.getData('text/plain');
      if (text) { e.preventDefault(); pasteText(text); }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste); };
  });
  const pipRatio = (digits === 3 || digits === 5 ? 10 ** -(digits - 1) : 10 ** -digits).toFixed(Math.max(0, digits === 3 || digits === 5 ? digits - 1 : digits));

  // ---------- price alerts: fire when the bid reaches the level ----------
  useEffect(() => {
    if (!features.alerts || !quotes.length) return;
    let changed = false;
    const next = alerts.map((a) => {
      const q = quotes.find((x) => x.symbol === a.symbol);
      if (!q || a.hit !== null) return a;
      const bid = Number(q.bid);
      if (!Number.isFinite(bid) || !crossed([a], a.symbol, bid).length) return a;
      changed = true;
      say('ok', t('tm.alert.hit', { symbol: a.symbol, price: q.bid }));
      return { ...a, hit: Date.now() };
    });
    if (changed) setAlerts(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes]);
  const addAlert = (price: number): string | null => {
    if (!symbol || bidP === null) return t('ht.chartWait');
    if (alerts.length >= ALERTS_MAX) return t('tm.alert.max', { n: String(ALERTS_MAX) });
    const bid = bidP / 10 ** digits;
    setAlerts([...alerts, { id: localId(), symbol, price, dir: alertDir(price, bid), at: Date.now(), hit: null }]);
    say('ok', t('tm.alert.made', { symbol, price: price.toFixed(digits) }));
    return null;
  };

  // ---------- drawings with undo / redo ----------
  const drawings = useMemo(() => shapesOf(drawMap[symbol] ?? []), [drawMap, symbol]);
  const hist: History<Shape> = histRef.current.get(symbol) ?? EMPTY_HISTORY;
  const setDrawings = (next: Shape[], from = drawings) => {
    histRef.current.set(symbol, record(hist, from));
    setDrawMap({ ...drawMap, [symbol]: next.slice(-SHAPES_PER_SYMBOL) });
    setHistTick((x) => x + 1);
  };
  const doUndo = () => { const r = undoH(hist, drawings); if (!r) return; histRef.current.set(symbol, r.h); setDrawMap({ ...drawMap, [symbol]: r.now }); setHistTick((x) => x + 1); };
  const doRedo = () => { const r = redoH(hist, drawings); if (!r) return; histRef.current.set(symbol, r.h); setDrawMap({ ...drawMap, [symbol]: r.now }); setHistTick((x) => x + 1); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); }
      // Ctrl + S saves the layout; "." opens the Layouts list (reference shortcuts).
      if (features.layouts && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyS') { e.preventDefault(); if (!modal && !nameDlg) void saveLayout(); }
      if (features.layouts && e.key === '.' && !e.ctrlKey && !e.metaKey && !e.altKey && !modal && !nameDlg && !(e.target as HTMLElement | null)?.isContentEditable) { e.preventDefault(); setModal('layouts'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---------- tabs, favourites ----------
  const pick = (s: string) => { setSymbol(s); if (!tabs.includes(s)) setTabs([...tabs, s].slice(-10)); };
  const closeTab = (s: string) => {
    const next = tabs.filter((x) => x !== s);
    setTabs(next);
    if (s === symbol && next[0]) setSymbol(next[0]);
  };
  const toggleFav = (s: string) => setFavs(favs.includes(s) ? favs.filter((x) => x !== s) : [...favs, s]);
  const toggleSide = (p: SidePanel) => setSide(side === p ? null : p);
  const openSearch = () => { setSide('instruments'); window.setTimeout(() => document.getElementById('tm-search')?.focus(), 0); };

  // ---------- multi-chart grid ----------
  const gridId: GridId = features.multiChart ? gridStored : '1';
  const gridN = gridCount(gridId);
  const activeIdx = Math.min(idxStored, gridN - 1);
  const cellList: ChartState[] = Array.from({ length: gridN }, (_, i) => cells[i] ?? { symbol, tf, type: ctype, studies: [], drawings: [] });
  const focusCell = (i: number) => {
    if (i === activeIdx || i >= gridN) return;
    const next = cellList[i]!;
    const list = cellList.slice();
    list[activeIdx] = { symbol, tf, type: ctype, studies: [...studyList], drawings: [] };
    setCells(list); setActiveIdx(i);
    setSelShape(null); setChartMenu(null);
    if (next.symbol !== symbol && qOf(next.symbol)) pick(next.symbol);
    setTf(next.tf); setCtype(next.type); setStudyList(next.studies);
  };
  const chooseGrid = (g: GridId) => {
    const n = gridCount(g);
    const list = cellList.slice(0, n);
    list[activeIdx] = { symbol, tf, type: ctype, studies: [...studyList], drawings: [] };
    while (list.length < n) list.push({ symbol, tf, type: ctype, studies: [], drawings: [] });
    setCells(list.slice(0, n)); setGridId(g);
    if (activeIdx >= n) setActiveIdx(0);
  };
  // Sync: the charts follow the one in focus (symbol, frame); time follows its scrolling, once a frame at most.
  useEffect(() => {
    if (gridN < 2 || !symbol || (!sync.symbol && !sync.tf)) return;
    if (cellList.every((c) => (!sync.symbol || c.symbol === symbol) && (!sync.tf || c.tf === tf))) return;
    setCells(cellList.map((c) => ({ ...c, symbol: sync.symbol ? symbol : c.symbol, tf: sync.tf ? tf : c.tf })));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the chart in focus or the switches change
  }, [gridN, symbol, tf, sync.symbol, sync.tf]);
  const viewRaf = useRef<number | null>(null);
  const viewNext = useRef<ViewAt | null>(null);
  const sendView = useCallback((v: ViewAt) => {
    viewNext.current = v;
    if (viewRaf.current !== null) return;
    viewRaf.current = window.requestAnimationFrame(() => { viewRaf.current = null; setViewAt(viewNext.current); });
  }, []);

  // ---------- save / load ----------
  // On the server (features.layouts): Save updates the layout in use, or makes a new one; Open, rename and delete work
  // on the customer's own list. Otherwise the older list kept in this browser is used.
  const layoutNow = (): LayoutData | null => {
    if (!symbol) return null;
    const charts = cellList.map((c, i) => (i === activeIdx ? { symbol, tf, type: ctype, studies: [...studyList], drawings: [...drawings] } : { ...c, drawings: shapesOf(drawMap[c.symbol] ?? []) }));
    // The chart in focus is saved first, so it opens in focus.
    const order = [activeIdx, ...charts.map((_, i) => i).filter((i) => i !== activeIdx)];
    const ordered = gridN > 1 ? order.map((i) => charts[i]!) : charts;
    return { grid: gridId, sync: gridN > 1 ? sync : DEFAULT_SYNC, charts: ordered };
  };
  const layCall = async (body: Record<string, unknown>): Promise<{ ok: boolean; layout?: SavedLayout | null; problem?: string }> => {
    setLayBusy(true);
    try {
      const r = await fetch('/api/chart-layouts', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 401) { window.location.assign('/login'); return { ok: false }; }
      const j = (await r.json()) as { ok: boolean; layout?: unknown; problem?: string };
      if (j.ok && j.layout !== null && j.layout !== undefined && !isSavedLayout(j.layout)) return { ok: false, problem: 'server' };
      return { ok: j.ok, layout: (j.layout ?? null) as SavedLayout | null, problem: j.problem };
    } catch { return { ok: false, problem: 'offline' }; } finally { setLayBusy(false); }
  };
  const layProblem = (p?: string) => say('error', t(p === 'name_taken' ? 'tm.lay.taken' : p === 'full' ? 'tm.lay.full' : p === 'rate' ? 'tm.lay.rate' : p === 'too_big' || p === 'bad' ? 'tm.lay.big' : 'tm.lay.fail'));
  const putLayout = (l: SavedLayout) => setLayouts([l, ...(layouts ?? []).filter((x) => x.id !== l.id)]);
  const problemText = (p?: string) => t(p === 'name_taken' ? 'tm.lay.taken' : p === 'full' ? 'tm.lay.full' : p === 'rate' ? 'tm.lay.rate' : p === 'too_big' || p === 'bad' ? 'tm.lay.big' : 'tm.lay.fail');
  /** A new layout (Save the first time, or Make a copy) under the name typed; it becomes the layout in use. Returns the
   *  message to show in the dialog, or null when it worked. */
  const saveLayoutAs = async (name: string, copy: boolean): Promise<string | null> => {
    const data = layoutNow();
    if (!data) return problemText();
    const r = await layCall({ action: 'create', name, data });
    if (!r.ok || !r.layout) return problemText(r.problem);
    putLayout(r.layout); setActiveLayout(r.layout.id); setSavedSig(JSON.stringify(data)); setNameDlg(null);
    say('ok', t(copy ? 'tm.lay.copied' : 'tm.save.done', { name: r.layout.name }));
    return null;
  };
  const activeLay = (layouts ?? []).find((x) => x.id === activeLayout) ?? null;
  const layDirty = !activeLay || JSON.stringify(layoutNow()) !== savedSig;
  /** Save (button or Ctrl + S): the layout in use is saved at once; with none yet, its name is asked first. */
  const saveLayout = async () => {
    const data = layoutNow();
    if (!data) return;
    if (!activeLay) { setNameDlg('new'); return; }
    const r = await layCall({ action: 'update', id: activeLay.id, data });
    if (!r.ok || !r.layout) { if (r.problem === 'missing') { setActiveLayout(''); setNameDlg('new'); } else layProblem(r.problem); return; }
    putLayout(r.layout); setSavedSig(JSON.stringify(data));
    say('ok', t('tm.save.done', { name: r.layout.name }));
  };
  const renameActive = async (name: string): Promise<string | null> => {
    if (!activeLay) return problemText();
    if (name === activeLay.name) { setNameDlg(null); return null; }
    const r = await layCall({ action: 'rename', id: activeLay.id, name });
    if (!r.ok || !r.layout) return problemText(r.problem);
    setLayouts((layouts ?? []).map((x) => (x.id === activeLay.id ? r.layout! : x))); setNameDlg(null);
    return null;
  };
  const openLayout = (id: string) => {
    const l = (layouts ?? []).find((x) => x.id === id);
    const c = l?.data.charts[0];
    if (!l || !c) return;
    if (!qOf(c.symbol)) { say('error', t('tm.save.gone', { symbol: c.symbol })); return; }
    if (l.data.charts.length > 1 && !features.multiChart) { say('error', t('tm.grid.off')); return; }
    pick(c.symbol); setTf(c.tf); setCtype(c.type); setStudyList(c.studies);
    const map = { ...drawMap };
    for (const ch of [...l.data.charts].reverse()) {
      histRef.current.set(ch.symbol, record<Shape>(histRef.current.get(ch.symbol) ?? EMPTY_HISTORY, shapesOf(drawMap[ch.symbol] ?? [])));
      map[ch.symbol] = ch.drawings;
    }
    setDrawMap(map);
    if (features.multiChart) { setGridId(l.data.grid); setSync(l.data.sync); setCells(l.data.charts.map((x) => ({ ...x, drawings: [] }))); setActiveIdx(0); }
    setActiveLayout(l.id);
    setSavedSig(JSON.stringify(l.data));
    say('ok', t('tm.save.loaded', { name: l.name }));
  };
  const deleteLayout = async (id: string) => {
    const r = await layCall({ action: 'delete', id });
    if (!r.ok && r.problem !== 'missing') { layProblem(r.problem); return false; }
    setLayouts((layouts ?? []).filter((x) => x.id !== id));
    if (activeLayout === id) setActiveLayout('');
    return true;
  };
  // Load the list once; charts saved in this browser before are moved to the server once (then removed here).
  useEffect(() => {
    if (!features.layouts) return;
    let alive = true;
    void (async () => {
      try {
        const r = await fetch('/api/chart-layouts', { credentials: 'same-origin', cache: 'no-store' });
        const j = (await r.json()) as { ok: boolean; layouts?: unknown[] };
        if (!alive || !j.ok || !Array.isArray(j.layouts)) { if (alive) setLayouts([]); return; }
        const list = j.layouts.filter(isSavedLayout);
        setLayouts(list);
      } catch { if (alive) setLayouts([]); }
    })();
    return () => { alive = false; };
  }, [features.layouts]);
  const movedLocal = useRef(false);
  useEffect(() => {
    if (!features.layouts || layouts === null || movedLocal.current || !saved.length) return;
    movedLocal.current = true;
    void (async () => {
      const added: SavedLayout[] = [];
      const names = layouts.map((x) => x.name);
      for (const s of saved) {
        const name = freeName(s.name, [...names, ...added.map((x) => x.name)]);
        const data: LayoutData = { grid: '1', sync: DEFAULT_SYNC, charts: [{ symbol: s.symbol, tf: s.tf, type: s.type, studies: s.studies ?? s.indicators.map(legacyStudy), drawings: s.drawings }] };
        const r = await layCall({ action: 'create', name, data });
        if (r.ok && r.layout) added.push(r.layout); else if (r.problem !== 'bad') return; // keep them here and try again next visit
      }
      setLayouts([...added, ...layouts]);
      setSaved([]);
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the server list has arrived
  }, [features.layouts, layouts === null]);
  // Pins and favourites follow the customer: read once from the server, then written back a second after a change.
  useEffect(() => {
    if (!features.layouts) return;
    let alive = true;
    void fetch('/api/chart-prefs', { credentials: 'same-origin', cache: 'no-store' }).then((r) => r.json() as Promise<{ ok: boolean; prefs?: unknown }>).then((j) => {
      if (!alive) return;
      if (j.ok && isChartPrefs(j.prefs)) { const p = j.prefs; setTfPins(p.tfPins); setFavTools(p.favTools); setStudyFavs(p.studyFavs); setTzPref(p.tz); setBreaks(p.breaks); if (p.style) setCstyle(p.style); }
      setPrefsReady(true);
    }, () => { if (alive) setPrefsReady(true); });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per visit
  }, [features.layouts]);
  useEffect(() => {
    if (!features.layouts || !prefsReady) return;
    const prefs: ChartPrefs = { tfPins, favTools, studyFavs, tz: tzPref, breaks, style: cstyle };
    if (!isChartPrefs(prefs)) return;
    const h = window.setTimeout(() => {
      void fetch('/api/chart-prefs', { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prefs }) }).catch(() => undefined);
    }, 1_000);
    return () => window.clearTimeout(h);
  }, [features.layouts, prefsReady, tfPins, favTools, studyFavs, tzPref, breaks, cstyle]);
  const saveChart = () => {
    if (!symbol) return;
    const at = Date.now();
    const s: SavedChart = { id: localId(), name: savedName(symbol, tfLabel(tf), at, locale), symbol, tf, type: ctype, indicators: [], studies: [...studyList], drawings: [...drawings], at };
    setSaved([s, ...saved].slice(0, SAVED_MAX));
    say('ok', t('tm.save.done', { name: s.name }));
  };
  const loadChart = (id: string) => {
    const s = saved.find((x) => x.id === id);
    if (!s) return;
    if (!qOf(s.symbol)) { say('error', t('tm.save.gone', { symbol: s.symbol })); return; }
    pick(s.symbol); setTf(s.tf); setCtype(s.type); setStudyList(s.studies ?? s.indicators.map(legacyStudy));
    histRef.current.set(s.symbol, record<Shape>(histRef.current.get(s.symbol) ?? EMPTY_HISTORY, shapesOf(drawMap[s.symbol] ?? [])));
    setDrawMap({ ...drawMap, [s.symbol]: s.drawings });
    say('ok', t('tm.save.loaded', { name: s.name }));
  };
  // ---------- one drawing: floating toolbar, right-click menu, settings ----------
  // ---------- drawing toolbar actions ----------
  const chooseTool = (x: Tool) => {
    setTool(x); setSelShape(null);
    if (isShapeKind(x)) setRecentTools(pushRecent(recentTools, x));
  };
  const hideWhat = (k: 'drawings' | 'indicators' | 'positions' | 'all') => {
    if (k === 'all') { const on = !(hideAll && hideInd && hidePos); setHideAll(on); setHideInd(on); setHidePos(on); }
    else if (k === 'drawings') setHideAll(!hideAll);
    else if (k === 'indicators') setHideInd(!hideInd);
    else setHidePos(!hidePos);
    setSelShape(null);
  };
  const removeWhat = (k: 'drawings' | 'indicators' | 'all') => {
    if (k !== 'indicators') { setDrawings([]); setSelShape(null); }
    if (k !== 'drawings') { setStudyList([]); setOnChart([]); }
  };
  const chooseRef = useRef(chooseTool);
  chooseRef.current = chooseTool;
  // Alt (Option) + letter picks a drawing tool, as in the reference (Alt + T trend line, Alt + H horizontal line…).
  useEffect(() => {
    if (!features.drawings) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      const k = toolForKey(e);
      if (!k) return;
      e.preventDefault();
      chooseRef.current(k);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [features.drawings]);
  const shapeById = (id: string | null) => (id ? drawings.find((x) => x.id === id) ?? null : null);
  const replaceShape = (sh: Shape) => setDrawings(drawings.map((x) => (x.id === sh.id ? sh : x)));
  const removeShape = (id: string) => { const sh = shapeById(id); if (!sh || sh.locked || lockAll) return; setDrawings(drawings.filter((x) => x.id !== id)); setSelShape(null); };
  const cloneShape = (id: string) => {
    const sh = shapeById(id);
    if (!sh) return;
    const span = Math.max(1, ...sh.pts.map((q) => q.p)) - Math.min(...sh.pts.map((q) => q.p));
    const copy = duplicateShape(sh, localId(), frameMs(tf) * 3, -(span || sh.pts[0]!.p * 0.002) * 0.1);
    setDrawings([...drawings, copy]);
    setSelShape(copy.id);
  };
  const orderShape = (id: string, front: boolean) => {
    const sh = shapeById(id);
    if (!sh) return;
    const rest = drawings.filter((x) => x.id !== id);
    setDrawings(front ? [...rest, sh] : [sh, ...rest]);
  };
  const hideShape = (id: string) => { const sh = shapeById(id); if (sh) { replaceShape({ ...sh, hidden: true }); setSelShape(null); } };
  /** Alerts work on a price: only drawings that are one price (horizontal line and ray, price label). */
  const shapeAlert = (sh: Shape) => (features.alerts && (sh.kind === 'hline' || sh.kind === 'hray' || sh.kind === 'pricelabel' || sh.kind === 'crossline')
    ? () => { const e = addAlert(Number(sh.pts[0]!.p.toFixed(digits))); if (e) say('error', e); } : null);
  const shapeBarFor = (sh: Shape) => (
    <ShapeBar shape={sh} locked={Boolean(sh.locked) || lockAll} onChange={replaceShape} onDelete={() => removeShape(sh.id)} onSettings={() => setShapeSet(sh.id)}
      onAlert={shapeAlert(sh)} onClone={() => cloneShape(sh.id)} onHide={() => hideShape(sh.id)} onOrder={(f) => orderShape(sh.id, f)} />
  );
  useEffect(() => { setSelShape(null); setShapeMenu(null); setShapeSet(null); }, [symbol]);

  const resetChart = () => { setTf(1); setCtype('candles'); setStudyList([]); if (drawings.length) setDrawings([]); setSettings(DEFAULT_SETTINGS); };

  // ---------- replay ----------
  const shownRaw = useMemo(() => (raw?.symbol === symbol && raw.tf === tf ? raw.candles : []), [raw, symbol, tf]);
  const replayCut = Boolean(replay && !replay.picking && replay.endT !== null);
  const replayEnd = replay && replay.endT !== null ? barsUpTo(shownRaw, replay.endT) : shownRaw.length;
  const startReplay = () => {
    if (replay) { setReplay(null); return; }
    if (shownRaw.length < 20) { say('error', t('tm.replay.short')); return; }
    setReplay({ endT: null, playing: false, picking: true });
  };
  /** Older history for replay, page by page (at most 40 pages), until a bar at or before `target` is in. */
  const seekOlder = async (target: number): Promise<readonly { t: number }[]> => {
    const have = rawRef.current;
    if (!have || !have.candles.length) return [];
    let list = have.candles, more = have.more;
    if (list[0]!.t <= target || !more) return list;
    setReplayBusy(true);
    try {
      for (let i = 0; i < 40 && more && list[0]!.t > target; i++) {
        const got = await getHist(have.symbol, have.tf, list[0]!.t, 500);
        if (!got || !got.candles.length) { more = false; break; }
        list = prependOlder(got.candles, list);
        more = got.more;
      }
      const all = list;
      setRaw((r) => (r && r.symbol === have.symbol && r.tf === have.tf ? { ...r, candles: prependOlder(all, r.candles), more } : r));
      return list;
    } finally { setReplayBusy(false); }
  };
  const replayJump = async (how: JumpHow) => {
    if (how === 'select') { setReplay({ endT: replay?.endT ?? null, playing: false, picking: true }); return; }
    if (how === 'random') {
      if (shownRaw.length < 30) { say('error', t('tm.replay.short')); return; }
      const i = 20 + Math.floor(Math.random() * (shownRaw.length - 30));
      setReplay({ endT: shownRaw[i]!.t, playing: false, picking: false });
      return;
    }
    const list = await seekOlder(-Infinity);
    if (list.length) setReplay({ endT: list[Math.min(10, list.length - 1)]!.t, playing: false, picking: false });
  };
  const replayDate = async (ms: number) => {
    const list = await seekOlder(ms);
    if (!list.length) return;
    const n = barsUpTo(list, ms);
    if (n === 0) say('ok', t('tm.replay.oldest'));
    setReplay({ endT: list[Math.max(0, n - 1)]!.t, playing: false, picking: false });
  };
  const shownRef = useRef(shownRaw);
  useEffect(() => { shownRef.current = shownRaw; }, [shownRaw]);
  useEffect(() => {
    if (!replay?.playing) return;
    const id = window.setInterval(() => setReplay((r) => (r ? replayStep(r, shownRef.current) : r)), 700);
    return () => window.clearInterval(id);
  }, [replay?.playing]);
  // After a timeframe change the new bars may start after the replay time: load older ones once for that moment.
  const seekKey = useRef('');
  useEffect(() => {
    const endT = replay?.endT;
    if (endT === null || endT === undefined || !raw || raw.symbol !== symbol || raw.tf !== tf || !raw.candles.length || raw.candles[0]!.t <= endT || !raw.more) return;
    const key = `${symbol}|${tf}|${endT}`;
    if (seekKey.current === key) return;
    seekKey.current = key;
    void seekOlder(endT);
  });

  // ---------- screenshot and full screen ----------
  const shotBlob = async (shared: boolean) => {
    const svg = chartRef.current?.querySelector<SVGSVGElement>('.tm-cell.is-active .ht-chart__svg') ?? chartRef.current?.querySelector<SVGSVGElement>('.ht-chart__svg');
    if (!svg) { say('error', t('ht.chartWait')); return null; }
    const bg = window.getComputedStyle(chartRef.current!.querySelector('.tm-chartwrap') ?? chartRef.current!).getPropertyValue('--tm-chart').trim() || '#0D0D0D';
    const blob = await chartPng(svg, bg, `Helogen · ${symbol} · ${tfLabel(tf)} · ${new Date().toLocaleString(locale)}`, shared).catch(() => null);
    if (!blob) say('error', t('tm.shot.fail'));
    return blob;
  };
  /** Snapshot menu. Links: the picture (without trade lines) is saved on the server and opened at /snapshot/<id>. */
  const shot = async (how: 'download' | 'copy' | 'link' | 'tab' | 'x') => {
    if (how === 'download') {
      const blob = await shotBlob(false);
      if (!blob) return;
      download(blob, `Helogen_${symbol}_${tfLabel(tf)}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`);
      say('ok', t('tm.shot.done'));
      return;
    }
    if (how === 'copy') {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) { say('error', t('tm.snap.copyNo')); return; }
      try {
        // The picture is handed over as a promise, so the copy keeps the click's permission while it is drawn.
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': shotBlob(false).then((b) => b ?? Promise.reject(new Error('no picture'))) })]);
        say('ok', t('tm.snap.copied'));
      } catch { say('error', t('tm.snap.copyNo')); }
      return;
    }
    // A tab opened now (during the click) is allowed; it is sent to the picture once the link is ready.
    const win = how === 'link' ? null : window.open('about:blank', '_blank');
    if (win) win.opener = null;
    say('ok', t('tm.snap.making'));
    const blob = await shotBlob(true);
    if (!blob) { win?.close(); return; }
    let id: string | null = null, problem: string | null = null;
    try {
      const r = await fetch('/api/chart-snapshots', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'image/png' }, body: blob });
      if (r.status === 401) { window.location.assign('/login'); return; }
      const j = (await r.json()) as { ok: boolean; id?: string; problem?: string };
      if (j.ok && j.id && /^[A-Za-z0-9_-]{22}$/.test(j.id)) id = j.id; else problem = j.problem ?? 'fail';
    } catch { problem = 'fail'; }
    if (!id) { win?.close(); say('error', t(problem === 'rate' ? 'tm.snap.rate' : 'tm.snap.fail')); return; }
    const url = `${window.location.origin}/snapshot/${id}`;
    if (how === 'link') {
      try { await navigator.clipboard.writeText(url); say('ok', t('tm.snap.linkCopied')); } catch { say('ok', url); }
      return;
    }
    const target = how === 'tab' ? url : `https://x.com/intent/post?text=${encodeURIComponent(`${t('tm.snap.tweet')} · ${symbol} ${tfLabel(tf)}`)}&url=${encodeURIComponent(url)}`;
    if (win) win.location.href = target; else window.open(target, '_blank', 'noopener');
    if (how === 'tab') say('ok', t('tm.snap.opened'));
  };
  useEffect(() => {
    const on = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void chartRef.current?.requestFullscreen?.().catch(() => say('error', t('tm.full.fail')));
  };

  // ---------- chart lines: positions, pending orders, alerts ----------
  const lines: ChartLine[] = useMemo(() => {
    if (replay) return [];
    const out: ChartLine[] = [];
    for (const p of settings.positions ? sum?.positions ?? [] : []) {
      if (p.symbol !== symbol) continue;
      const pl = p.profitMinor === null ? '' : ` · ${formatMoney(BigInt(p.profitMinor), cur, { locale, sign: 'always' })}`;
      const op = toPoints(p.openPrice, p.digits);
      if (op !== null) out.push({ price: op, tone: p.side, label: `${p.side === 'buy' ? 'BUY' : 'SELL'} ${p.volume}${pl}` });
      const s = p.stopLoss ? toPoints(p.stopLoss, p.digits) : null;
      if (s !== null) out.push({ price: s, tone: 'sl', label: `SL ${p.stopLoss}` });
      const tpp = p.takeProfit ? toPoints(p.takeProfit, p.digits) : null;
      if (tpp !== null) out.push({ price: tpp, tone: 'tp', label: `TP ${p.takeProfit}` });
    }
    for (const o of settings.orders ? pending : []) {
      if (o.symbol !== symbol) continue;
      const pp = toPoints(o.price, o.digits);
      if (pp !== null) out.push({ price: pp, tone: 'pending', label: `${t(`ht.kind.${o.side}_${o.kind}` as MessageKey)} ${o.volume}` });
    }
    for (const sg of signals) {
      const tone = sg.direction === 'sell' ? 'sell' as const : 'buy' as const;
      const e = sg.entry ? toPoints(sg.entry, digits) : null;
      if (e !== null) out.push({ price: e, tone, label: `${t('tm.sig.short')} ${t(tone === 'buy' ? 'ht.buy' : 'ht.sell')} ${sg.entry}` });
      for (const tg of sg.targets) { const v = toPoints(tg, digits); if (v !== null) out.push({ price: v, tone: 'tp', label: `${t('tm.sig.target')} ${tg}` }); }
      const st = sg.stop ? toPoints(sg.stop, digits) : null;
      if (st !== null) out.push({ price: st, tone: 'sl', label: `${t('tm.sig.stop')} ${sg.stop}` });
    }
    if (features.alerts && settings.alerts) for (const a of alerts) if (a.symbol === symbol && a.hit === null) out.push({ price: Math.round(a.price * 10 ** digits), tone: 'alert', label: `${t('tm.alert.short')} ${a.price.toFixed(digits)}` });
    return out;
  }, [sum, pending, alerts, symbol, cur, locale, t, digits, replay, features.alerts, settings.positions, settings.orders, settings.alerts, signals]);

  // Session shading over the bars on screen (and up to a day past the newest one).
  const shading = useMemo(() => {
    if (!hours || !features.sessions || !settings.sessions || !shownRaw.length) return [];
    const from = shownRaw[0]!.t;
    const to = Math.max(now, shownRaw[shownRaw.length - 1]!.t) + 86_400_000;
    return closedSpans(hours, from, to);
  }, [hours, features.sessions, settings.sessions, shownRaw, now]);
  const marks: ChartEvent[] = useMemo(() => {
    if (!features.calendar || !settings.events) return [];
    const mine = currenciesOf(symbol);
    return cal.items.filter((e) => mine.includes(e.currency) && settings.impacts[e.importance]).map((e) => ({ t: Date.parse(e.time), title: `${e.currency} · ${e.title}`, importance: e.importance })).filter((e) => Number.isFinite(e.t));
  }, [cal.items, symbol, features.calendar, settings.events, settings.impacts]);

  // ---------- render ----------
  const conn = load === 'offline' ? 'offline' : prices?.status === 'live' ? 'live' : prices?.status === 'stale' ? 'stale' : prices ? 'down' : 'stale';
  const level = sum?.marginLevelBp == null ? '—' : `${(sum.marginLevelBp / 100).toFixed(2)}%`;
  const hidden = new Set<SidePanel>([...(features.calendar ? [] : ['calendar' as const]), ...(features.alerts ? [] : ['alerts' as const])]);
  const activeAlerts = alerts.filter((a) => a.hit === null).length;
  const chartRaw = replayCut ? shownRaw.slice(0, Math.max(1, replayEnd)) : shownRaw;
  const plain = (m: string) => formatMoney(BigInt(m), cur, { locale, symbol: false });
  const figures = {
    balance: sum ? plain(sum.balanceMinor) : '—', equity: sum ? plain(sum.equityMinor) : '—', margin: sum ? plain(sum.marginMinor) : '—',
    free: sum ? plain(sum.freeMarginMinor) : '—', level, leverage: sum ? `1:${sum.leverage}` : '—',
  };

  const mainChart = symbol ? (
                    <PriceChart variant="terminal" symbol={symbol} name={quote?.name ?? symbol} digits={raw?.symbol === symbol ? raw.digits : digits} precision={shownDigits(cstyle, raw?.symbol === symbol ? raw.digits : digits)} raw={chartRaw}
                      tf={tf} grouped type={ctype} bid={replay ? null : bidP} ask={replay ? null : askP} lines={hidePos ? NO_LINES : lines} tool={tool} cursor={cursor}
                      shapes={features.drawings ? drawings : undefined} onShapes={features.drawings ? (next) => setDrawings(next) : undefined} selected={selShape} onSelect={setSelShape} newId={localId}
                      keepDrawing={keepDraw} lockAll={lockAll} hideShapes={hideAll}
                      onShapeMenu={(id, x, y) => setShapeMenu({ id, x, y })} shapeBar={(sh) => shapeBarFor(sh)}
                      studyList={features.indicators && !hideInd ? studyList : []} onStudy={onStudy} volume={settings.volume} grid={settings.grid} askLine={settings.askLine} countdown={settings.countdown && !replay} magnet={magnet} magnetMode={magnetMode} snapInd={snapInd} sticker={sticker} chartIcon={chartIcon} drawDefaults={drawTpl.def} autoDrawTick={autoTick} utc={settings.utc} tz={tzPref === 'local' && settings.utc ? 'UTC' : tzPref} sessionBreaks={breaks}
                      onChartMenu={(at, acts) => { setShapeMenu(null); setChartMenu({ x: at.x, y: at.y, price: at.price, t: at.t, acts }); }} onTimeMenu={(at, acts) => setTimeMenu({ ...at, acts })}
                      onTitle={() => setModal('symbol')} onFrame={() => setIvl(tfLabel(tf))}
                      closed={shading} events={marks} icon={<PairIcon symbol={symbol} category={quote?.category} size={18} />}
                      onToolDone={() => setTool('cross')} onSettings={() => toggleSide('settings')} settingsLabel={t('tm.side.settings')}
                      rightBars={cstyle.rightBars ?? DEFAULT_RIGHT_BARS} startBars={cstyle.startBars ?? DEFAULT_START_BARS} paintKey={paintKey(cstyle)} legendShow={cstyle.legend} watermark={cstyle.watermark} crossBus={gridN > 1 && sync.crosshair ? crossBus : undefined} onView={gridN > 1 && sync.time ? sendView : undefined}
                      compare={compareSeries} studies={hideInd ? NO_STUDIES : studies} scaleOpts={scale} hideSeries={hideSeries} seriesOnTop={seriesTop} labelSide={settings.align}
                      onNeedOlder={replay ? undefined : () => void loadOlder()} olderBusy={older}
                      pickBar={replay?.picking ? (t0) => setReplay({ endT: t0, playing: false, picking: false }) : null}
                      onShowSeries={() => setHideSeries(false)} onRemoveStudy={(id) => setOnChart(onChart.filter((x) => x.id !== id))} onRemoveCompare={removeCompare}
                      onPlus={features.alerts ? (price) => { const e = addAlert(Number(price.toFixed(digits))); if (e) say('error', e); } : undefined}
                      legendExtra={<LegendMenu price={lastPrice} onCopy={() => void copyPrice()} onPaste={() => void paste()} onTable={() => setModal('table')}
                        top={seriesTop} onTop={setSeriesTop} left={scale.left} onPin={(l) => setScale({ ...scale, left: l })} onHide={() => setHideSeries(true)} onSettings={() => setModal('chartset')} />}
                      corner={<ScaleMenu value={scale} onChange={setScale} ratio={pipRatio} onMore={() => setModal('chartset')} open={scaleOpen} onOpen={setScaleOpen} />} />
                  ) : <div className="ht-chart"><div className="ht-empty"><strong>{t('ht.chartWait')}</strong></div></div>;
  return (
    <div className="tm" data-theme={theme} data-state={load} data-side={side ?? 'none'} data-panel={panelOn ? 'on' : 'off'} data-bottom={bottomOpen ? 'on' : 'off'}>
      <TerminalHeader me={me} accounts={accounts} accountId={accountId} figures={figures} hidden={hideBal} onHidden={setHideBal}
        onLog={() => window.open('/api/history-csv', '_blank', 'noopener')} onDeposit={() => setModal('deposit')}
        topUp={features.topUp ? topUp : null} demoHref={demoHref} onRefresh={() => void refresh()}
        theme={theme} themeOn={features.lightTheme} onTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} notices={notices} avatarSrc={avatarSrc} email={email} />
      <InstrumentTabs tabs={tabList} symbol={symbol} quotes={quotes} favs={favs} onFavs={setFavs} statusOf={statusOf} onPick={pick} onClose={closeTab} />

      <div className="tm-body">
        <GlobalSidebar open={side} onToggle={toggleSide} hidden={hidden} alertCount={activeAlerts} />
        <div className="tm-work">
          <div className="tm-top">
            {side === 'instruments' ? (
              <InstrumentsPanel quotes={quotes} symbol={symbol} favs={favs} onFav={toggleFav} onPick={pick} dirOf={(s) => dirs.current.get(s)?.dir ?? null} onClose={() => setSide(null)} />
            ) : side === 'calendar' ? (
              <CalendarPanel state={cal.state} items={cal.items} symbolCurrencies={currenciesOf(symbol)} onReload={() => void loadCal()} onClose={() => setSide(null)} />
            ) : side === 'alerts' ? (
              <AlertsPanel symbol={symbol} digits={digits} bid={freshQ?.bid ?? null} alerts={alerts} onAdd={addAlert}
                onRemove={(id) => setAlerts(alerts.filter((a) => a.id !== id))} onClearHit={() => setAlerts(alerts.filter((a) => a.hit === null))} onClose={() => setSide(null)} />
            ) : side === 'info' ? (
              <InfoPanel quote={quote} digits={digits} status={statusOf(symbol)} hours={hours} onClose={() => setSide(null)} />
            ) : side === 'settings' ? (
              <SettingsPanel settings={settings} onChange={setSettings} onClose={() => setSide(null)} signalsOn={features.signals} calendarOn={features.calendar} />
            ) : side === 'code' && features.scripts ? (
              <CodePanel saved={scripts} onSaved={setScripts} say={say} onClose={() => setSide(null)}
                onAdd={(name, code) => setOnChart([...onChart.filter((x) => x.name !== name), { id: localId(), name, code, at: Date.now() }].slice(-10))} />
            ) : null}

            <div className="tm-center">
              <section className="tm-chartbox" ref={chartRef} aria-label={t('ht.chartLabel', { symbol })}>
                <ChartControlToolbar tf={tf} onTf={setTf} pins={tfPins} onPins={setTfPins} type={ctype} onType={setCtype} indCount={(features.indicators ? studyList.length : 0) + (features.scripts ? onChart.length : 0)} onIndicators={features.indicators || features.scripts ? () => setModal('indicators') : null}
                  onAdd={() => (features.compare ? setModal('compare') : openSearch())} replayOn={Boolean(replay)} onReplay={startReplay} replayAllowed={features.replay}
                  canUndo={hist.past.length > 0} canRedo={hist.future.length > 0} onUndo={doUndo} onRedo={doRedo}
                  panelOn={panelOn} onPanel={() => setPanelOn(!panelOn)}
                  grid={features.multiChart ? gridId : null} onGrid={chooseGrid} sync={sync} onSync={setSync}
                  saved={features.layouts ? (layouts ?? []) : saved} active={features.layouts ? activeLayout : ''} onSave={features.layouts ? () => void saveLayout() : saveChart} onSaveNew={null}
                  layoutName={features.layouts ? activeLay?.name ?? null : null} dirty={layDirty} onCopy={features.layouts ? () => setNameDlg('copy') : null} onRenameLayout={features.layouts && activeLay ? () => setNameDlg('rename') : null}
                  onManage={features.layouts ? () => setModal('layouts') : null} onLoad={features.layouts ? openLayout : loadChart} onDelete={features.layouts ? null : (id) => setSaved(saved.filter((s) => s.id !== id))} onReset={() => { resetChart(); setActiveLayout(''); }}
                  onAlert={features.alerts ? () => setSide('alerts') : null} onShot={features.screenshot ? (how) => void shot(how) : null} share={features.share} full={full} onFull={toggleFull}
                  quick={features.quickTrade && quote && !panelOn ? { bid: freshQ?.bid ?? '—', ask: freshQ?.ask ?? '—', spread: freshQ ? spreadTxt ?? '—' : '—', tradable: tradable && Boolean(freshQ), busy: quickBusy,
                    oneClick: orderForm === 'oneClick' ? { volume: orderVol, onVolume: setOrderVol } : undefined } : null}
                  onSide={(sd) => (orderForm === 'oneClick' ? void quickOpen(sd) : (setPanelOn(true), setQuickPick({ side: sd, n: Date.now() })))} />
                <div className="tm-chartwrap" style={styleVars(cstyle)}>
                  {features.drawings ? <ChartDrawingToolbar tool={tool} onTool={chooseTool} cursor={cursor} onCursor={setCursor} sticker={sticker} onSticker={setSticker} chartIcon={chartIcon} onChartIcon={setChartIcon} onAutoDraw={() => setAutoTick((n) => n + 1)}
                    magnet={magnet} onMagnet={() => setMagnet(!magnet)} magnetMode={magnetMode} onMagnetMode={setMagnetMode} snapInd={snapInd} onSnapInd={() => setSnapInd(!snapInd)}
                    keep={keepDraw} onKeep={() => setKeepDraw(!keepDraw)} lockAll={lockAll} onLockAll={() => setLockAll(!lockAll)}
                    hide={{ drawings: hideAll, indicators: hideInd, positions: hidePos }} onHide={hideWhat}
                    sync={gridN > 1 ? sync.drawings : null} onSync={() => setSync({ ...sync, drawings: !sync.drawings })}
                    counts={{ drawings: drawings.length, indicators: (features.indicators ? studyList.length : 0) + (features.scripts ? onChart.length : 0) }} onRemove={removeWhat}
                    folded={folded} onFold={() => setFolded(!folded)} symbol={symbol} favs={favTools} onFavs={(f) => { if (f.length > favTools.length) setFavBarOn(true); setFavTools(f); }} favBar={favBarOn} onFavBar={() => setFavBarOn(!favBarOn)} last={toolLast} onLast={setToolLast}
                    recent={recentTools} collapsed={toolsShut} onCollapsed={setToolsShut} onTree={() => setModal('tree')} /> : null}
                  {features.drawings && favBarOn && !replay ? <FavBar favs={favTools} tool={tool} at={favBarAt} onAt={setFavBarAt} onPick={(k) => { chooseTool(k); const r = railOf(k); if (r && toolLast[r] !== k) setToolLast({ ...toolLast, [r]: k }); }} /> : null}
                  {gridN > 1 ? (
                    <div className="tm-grid" style={{ gridTemplateColumns: `repeat(${GRIDS[gridId][0]}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${GRIDS[gridId][1]}, minmax(0, 1fr))` }}>
                      {cellList.map((c, i) => (i === activeIdx
                        ? <div key={`c${i}`} className="tm-cell is-active" role="group" aria-label={t('tm.grid.cell', { n: String(i + 1), symbol })}>{mainChart}</div>
                        : <GridCell key={`c${i}`} chart={c} quote={qOf(c.symbol)} drawings={sync.drawings && features.drawings && !hideAll ? shapesOf(drawMap[c.symbol] ?? []) : NO_SHAPES} crossBus={sync.crosshair ? crossBus : undefined}
                            viewAt={sync.time ? viewAt : null} tz={tzPref === 'local' && settings.utc ? 'UTC' : tzPref} breaks={breaks} grid={settings.grid} volume={settings.volume} look={cstyle}
                            onFocus={() => focusCell(i)} label={t('tm.grid.cell', { n: String(i + 1), symbol: c.symbol })} />))}
                    </div>
                  ) : mainChart}
                  {replay ? (
                    <ReplayBar picking={replay.picking} playing={replay.playing} atEnd={replayEnd >= shownRaw.length} live={replay.endT === null} busy={replayBusy}
                      onJump={(h) => void replayJump(h)} onDate={(ms) => void replayDate(ms)}
                      onPlay={() => setReplay({ ...replay, playing: !replay.playing })} onForward={() => setReplay(replayStep({ ...replay, playing: false }, shownRaw))}
                      onRealtime={() => setReplay({ endT: null, playing: false, picking: false })} onClose={() => setReplay(null)} />
                  ) : null}
                </div>
              </section>
              <BottomTradingPanel columns={columns} onColumns={setColumns} tab={bottom} onTab={setBottom} open={bottomOpen} onOpen={setBottomOpen} positions={sum?.positions ?? []} pending={pending} closed={closed}
                loaded={Boolean(sum)} priced={Boolean(sum?.priced)} money={money} onPick={pick} post={post} say={say} refresh={refresh}
                priceOf={(s, sd) => { const q = qOf(s); return q ? (sd === 'buy' ? q.ask : q.bid) : null; }} />
            </div>

            {panelOn && symbol ? (
              <MarketInfoPanel symbol={symbol} name={quote?.name ?? symbol} category={quote?.category} state={marketState} onClose={() => setPanelOn(false)} onHours={() => setSide('info')}>
                <OrderForm base={base} symbol={symbol} bid={freshQ?.bid ?? null} ask={freshQ?.ask ?? null} digits={digits} tradable={tradable} pick={quickPick} currency={cur}
                  spreadText={spreadTxt ? (digits === 3 || digits === 5 ? t('tm.spreadPips', { n: spreadTxt }) : `${spreadTxt} ${quoteCcy(symbol)}`) : null} paused={paused} chartOnly={quote?.trade === 'close_only' && !prices?.tradingPaused} pendingOn={pendingOn}
                  kind={me?.kind ?? 'demo'} positionsCount={sum?.positions.length ?? 0} money={(m) => money(m)} post={post} say={say} refresh={refresh}
                  onPlaced={(mode) => { setBottom(mode === 'pending' ? 'pending' : 'open'); setBottomOpen(true); }}
                  form={orderForm} onForm={chooseForm} volume={orderVol} onVolume={setOrderVol} />
              </MarketInfoPanel>
            ) : null}
          </div>
          <AccountStatistics equity={sum ? money(sum.equityMinor) : '—'} free={sum ? money(sum.freeMarginMinor) : '—'} balance={sum ? money(sum.balanceMinor) : '—'}
            margin={sum ? money(sum.marginMinor) : '—'} level={level} marginCall={Boolean(sum?.marginCall)} conn={conn} />
        </div>
      </div>

      {askForm ? <FormNotice kind={askForm} onCancel={() => setAskForm(null)}
        onProceed={(never) => { if (never) (askForm === 'risk' ? setRiskOk : setOneClickOk)(true); setOrderForm(askForm); setAskForm(null); }} /> : null}
      {ivl !== null ? <IntervalBox start={ivl} onPick={setTf} onClose={() => setIvl(null)} /> : null}
      {modal === 'deposit' ? <DepositModal demoHref={demoHref} onClose={() => setModal(null)} />
        : modal === 'symbol' ? <SymbolSearchModal quotes={quotes} current={symbol} onPick={pick} onClose={() => setModal(null)} />
        : modal === 'compare' ? <CompareModal quotes={quotes} main={symbol} list={cmpOn} onAdd={addCompare} onRemove={removeCompare} onOpen={pick} onClose={() => setModal(null)} />
        : modal === 'table' ? <TableModal title={t('tm.tbl.title', { symbol, tf: tfLabel(tf) })} rows={chartRaw} digits={raw?.symbol === symbol ? raw.digits : digits} locale={locale} onClose={() => setModal(null)} />
        : modal === 'chartset' ? <ChartSettingsModal settings={settings} onChange={setSettings} style={cstyle} onStyle={setCstyle} scale={scale} onScale={setScale} digits={raw?.symbol === symbol ? raw.digits : digits} onClose={() => setModal(null)} />
        : modal === 'indicators' ? (
          <IndicatorsDialog builtIn={features.indicators} count={studyList.length} favs={studyFavs} onFavs={setStudyFavs} onClose={() => setModal(null)}
            onAdd={(type) => { if (studyList.length < STUDIES_MAX) setStudyList([...studyList, newStudy(type, localId())]); }}
            scripts={features.scripts ? scripts : []}
            onAddScript={features.scripts ? (sc) => setOnChart([...onChart.filter((x) => x.name !== sc.name), { id: localId(), name: sc.name, code: sc.code, at: Date.now() }].slice(-10)) : null}
            onCreate={features.scripts ? () => setSide('code') : null} />
        ) : null}
      {studySet && studyList.find((x) => x.id === studySet) ? (
        <StudySettings key={studySet} study={studyList.find((x) => x.id === studySet)!} onClose={() => setStudySet(null)}
          onSave={(st) => { setStudyList(studyList.map((x) => (x.id === st.id ? st : x))); setStudySet(null); }} />
      ) : null}
      {chartMenu ? (() => {
        const dg = raw?.symbol === symbol ? raw.digits : digits;
        const px = chartMenu.price.toFixed(dg);
        const kinds = quote ? pendingKindsAt(Number(px), Number(quote.bid), Number(quote.ask)) : null;
        return <ChartMenu x={chartMenu.x} y={chartMenu.y} price={px} symbol={symbol} onClose={() => setChartMenu(null)}
          onReset={chartMenu.acts.reset}
          onCopy={() => { void navigator.clipboard.writeText(px).then(() => say('ok', t('tm.leg.copied', { price: px })), () => say('error', t('tm.code.copyFail'))); }}
          onPaste={() => void paste()}
          onAlert={features.alerts ? () => { const e = addAlert(Number(px)); if (e) say('error', e); } : null}
          onOrder={pendingOn && tradable && !replay && kinds ? (sd) => { setPanelOn(true); setQuickPick({ side: sd, n: Date.now(), price: px }); } : null} kinds={kinds}
          locked={chartMenu.acts.locked !== null} onLock={() => chartMenu.acts.lockLine(chartMenu.acts.locked !== null ? null : chartMenu.t)}
          onTable={() => setModal('table')} onTree={() => setModal('tree')}
          studies={(features.indicators ? studyList.length : 0) + (features.scripts ? onChart.length : 0)} onRemoveStudies={() => { setStudyList([]); setOnChart([]); }}
          drawings={features.drawings ? drawings.length : 0} onRemoveDrawings={() => { setDrawings([]); setSelShape(null); }}
          onSettings={() => setModal('chartset')} />;
      })() : null}
      {timeMenu ? <TimeMenu x={timeMenu.x} y={timeMenu.y} tz={tzPref === 'local' && settings.utc ? 'UTC' : tzPref} onTz={(z) => { setTzPref(z); if (settings.utc !== (z === 'UTC')) setSettings({ ...settings, utc: z === 'UTC' }); }}
        breaks={breaks} onBreaks={() => setBreaks(!breaks)} onReset={timeMenu.acts.reset} onMore={() => setModal('chartset')} onClose={() => setTimeMenu(null)} /> : null}
      {modal === 'layouts' ? <LayoutsDialog layouts={layouts} active={activeLayout || null} busy={layBusy} sort={laySort} onSort={setLaySort} onOpen={(id) => { openLayout(id); setModal(null); }}
        onDelete={deleteLayout} onClose={() => setModal(null)} /> : null}
      {nameDlg === 'new' ? <LayoutNameDialog title={t('tm.lay.newTitle')} label={t('tm.lay.newLabel')} initial="" okLabel={t('ht.save')} busy={layBusy}
        onOk={(n) => saveLayoutAs(n, false)} onClose={() => setNameDlg(null)} /> : null}
      {nameDlg === 'copy' ? <LayoutNameDialog title={t('tm.lay.copyTitle')} label={t('tm.lay.nameLabel')} initial={copyName(activeLay?.name ?? savedName(symbol, tfLabel(tf), Date.now(), locale).slice(0, 34), (layouts ?? []).map((x) => x.name))}
        okLabel={t('tm.lay.copyBtn')} busy={layBusy} onOk={(n) => saveLayoutAs(n, true)} onClose={() => setNameDlg(null)} /> : null}
      {nameDlg === 'rename' && activeLay ? <LayoutNameDialog title={t('tm.lay.renameTitle')} label={t('tm.lay.nameLabel')} initial={activeLay.name} okLabel={t('tm.lay.renameBtn')} busy={layBusy}
        onOk={renameActive} onClose={() => setNameDlg(null)} /> : null}
      {modal === 'tree' ? <ObjectTree shapes={features.drawings ? drawings : []} studies={features.indicators ? studyList : []} scripts={features.scripts ? onChart : []}
        onShape={(id, a) => {
          const sh = shapeById(id);
          if (!sh) return;
          if (a === 'remove') removeShape(id);
          else if (a === 'toggle') replaceShape({ ...sh, hidden: !sh.hidden });
          else if (a === 'lock') replaceShape({ ...sh, locked: !sh.locked });
          else if (a === 'select') { if (sh.hidden) replaceShape({ ...sh, hidden: false }); setSelShape(id); setModal(null); }
          else { const n = cleanName(a.rename); if (n) replaceShape({ ...sh, name: n }); }
        }} onStudy={(id, a) => onStudy(id, a)} onScript={(id) => setOnChart(onChart.filter((x) => x.id !== id))}
        onClose={() => setModal(null)} /> : null}
      {shapeMenu && shapeById(shapeMenu.id) ? (() => {
        const sh = shapeById(shapeMenu.id)!;
        return <ShapeMenu x={shapeMenu.x} y={shapeMenu.y} shape={sh} locked={Boolean(sh.locked) || lockAll} onClose={() => setShapeMenu(null)}
          onSettings={() => setShapeSet(sh.id)} onClone={() => cloneShape(sh.id)} onLock={() => replaceShape({ ...sh, locked: !sh.locked })}
          onHide={() => hideShape(sh.id)} onOrder={(f) => orderShape(sh.id, f)} onDelete={() => removeShape(sh.id)} onAlert={shapeAlert(sh)} />;
      })() : null}
      {shapeSet && shapeById(shapeSet) ? (
        <ShapeSettings key={shapeSet} shape={shapeById(shapeSet)!} digits={raw?.symbol === symbol ? raw.digits : digits}
          onSave={(sh) => { replaceShape(sh); setShapeSet(null); }} onClose={() => setShapeSet(null)} templates={drawTpl} onTemplates={setDrawTpl} />
      ) : null}
      <div className="tm-notes" aria-live="polite">
        {notes.map((n) => (
          <p key={n.id} className={`tm-note tm-note--${n.tone}`} role={n.tone === 'error' ? 'alert' : 'status'}>
            <span>{n.text}</span>
            <button type="button" className="tm-ib tm-ib--sm" aria-label={t('ht.dismiss')} onClick={() => setNotes((x) => x.filter((y) => y.id !== n.id))}><Icon d={I.close} size={12} /></button>
          </p>
        ))}
      </div>
      {load === 'error' && !sum ? (
        <div className="tm-overlay" role="alert"><strong>{t('term.err.title')}</strong><span>{t('term.err.text')}</span>
          <button type="button" className="tm-btn tm-btn--accent" onClick={() => void refresh()}>{t('state.retry')}</button></div>
      ) : load === 'offline' && !sum ? (
        <div className="tm-overlay" role="alert"><strong>{t('term.offline.title')}</strong><span>{t('term.offline.text')}</span></div>
      ) : null}
    </div>
  );

  /** Order form choice: one-click asks the risk notice first, unless the customer said not to show it again. */
  function chooseForm(f: Form) {
    if (f !== orderForm && ((f === 'oneClick' && !oneClickOk) || (f === 'risk' && !riskOk))) { setAskForm(f); return; }
    setOrderForm(f);
  }
  /** One-click trading from the chart toolbar: a market order at once, no panel and no confirm (the customer agreed in
   *  the notice). One order per press: a second press while the first is on its way does nothing. */
  async function quickOpen(sd: Side) {
    if (quickLock.current || !tradable || !freshQ || replay) return;
    const vol = orderVol.trim();
    if (!isVolumeText(vol)) { say('error', t('tm.quick.badVolume')); return; }
    quickLock.current = true; setQuickBusy(true);
    try {
      const r = await post({ action: 'open', symbol, side: sd, volume: vol, stopLoss: '', takeProfit: '', idempotencyKey: newKey() });
      if (r.ok) {
        say('ok', t('ht.done.open', { side: t(sd === 'buy' ? 'ht.buy' : 'ht.sell'), volume: vol, symbol, ticket: r.ticket ?? '' }));
        setBottom('open'); setBottomOpen(true);
      } else say('error', r.message ?? t('term.err.text'));
      await refresh();
    } finally { quickLock.current = false; setQuickBusy(false); }
  }

  async function post(body: Record<string, unknown>): Promise<{ ok: boolean; message?: string; ticket?: string }> {
    try {
      const r = await fetch(base, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (r.status === 401) { window.location.assign('/login'); return { ok: false }; }
      return (await r.json()) as { ok: boolean; message?: string; ticket?: string };
    } catch {
      return { ok: false, message: t('term.offline.text') };
    }
  }
}
