'use client';
// Chart drawing toolbar, version 2 (owner's master brief 2026-12-14, "TradingView-style drawing toolbar"): a compact
// left rail in the reference's order. Top: cursors; the six tool buttons (lines and channels, Fibonacci and Gann,
// patterns, forecasting and measuring, shapes, annotations), each showing the last tool used from it, with a side
// menu of headed sections (icon, name, shortcut, star); emojis and stickers. Then ruler and zoom; magnet (weak,
// strong, snap to indicators), keep drawing, lock, hide (drawings, indicators, positions and orders, all), sync,
// remove (asks first); tool search, object tree; the starred tools. The tab on its edge folds it away.
// The rail only chooses tools: drawing happens in app/_chart (shapes-layer.tsx, price-chart.tsx).
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { STICKERS } from '@/lib/terminal/drawings';
import { CHART_ICONS, CHART_ICON_NAMES, type ChartIcon } from '@/lib/terminal/chart-icons';

/** The AI button (|✧|): two bars with a spark between them, drawn for Helogen. */
const AI_ICON = <><path d="M4.5 5v14M19.5 5v14" /><path d="M12 6.5l1.4 4.1 4.1 1.4-4.1 1.4L12 17.5l-1.4-4.1L6.5 12l4.1-1.4z" /></>;
import { FAV_TOOLS_MAX, isShapeKind, type ShapeGroup, type ShapeKind, type Tool } from '@/lib/terminal/shapes';
import { RAIL, CURSORS, SHORTCUTS, railOf, sectionTools, searchTools, shortcutText, type Cursor, type MagnetMode, type RailKey } from '@/lib/terminal/tool-menu';
import { Icon, I } from './icons';
import { TOOL_ICON } from './tool-icons';
import { Pop } from './pop';

export const stLabel = (k: ShapeKind) => `tm.st.${k}` as MessageKey;
export type HideKey = 'drawings' | 'indicators' | 'positions';
export type RemoveKey = 'drawings' | 'indicators' | 'all';

export interface DrawingRailProps {
  tool: Tool; onTool: (t: Tool) => void;
  cursor: Cursor; onCursor: (c: Cursor) => void;
  sticker: string; onSticker: (s: string) => void;
  /** The icon the Icons tool places next. */
  chartIcon: ChartIcon; onChartIcon: (i: ChartIcon) => void;
  /** The AI button: auto-draw support, resistance and trend lines from the chart's bars. */
  onAutoDraw?: () => void;
  magnet: boolean; onMagnet: () => void; magnetMode: MagnetMode; onMagnetMode: (m: MagnetMode) => void; snapInd: boolean; onSnapInd: () => void;
  keep: boolean; onKeep: () => void; lockAll: boolean; onLockAll: () => void;
  hide: Record<HideKey, boolean>; onHide: (k: HideKey | 'all') => void;
  /** Multi-chart layouts only: drawings shown on every chart of the same market. */
  sync: boolean | null; onSync: () => void;
  counts: { drawings: number; indicators: number }; onRemove: (k: RemoveKey) => void;
  folded: boolean; onFold: () => void;
  favs: readonly ShapeKind[]; onFavs: (f: ShapeKind[]) => void;
  /** The floating favorites bar over the chart: shown or not (the star at the bottom of the rail). */
  favBar: boolean; onFavBar: () => void;
  last: Partial<Record<RailKey, ShapeKind>>; onLast: (l: Partial<Record<RailKey, ShapeKind>>) => void;
  recent: readonly ShapeKind[];
  collapsed: readonly ShapeGroup[]; onCollapsed: (c: ShapeGroup[]) => void;
  onTree: () => void; symbol: string;
}

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function ChartDrawingToolbar(p: DrawingRailProps) {
  const { t } = useUI();
  const { tool, onTool, favs, onFavs, last, onLast } = p;
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(isMac()), []);
  const name = (k: ShapeKind) => t(stLabel(k));
  const pick = (k: ShapeKind) => {
    onTool(k);
    const r = railOf(k);
    if (r && last[r] !== k) onLast({ ...last, [r]: k });
  };
  const keys = (k: ShapeKind) => { const s = SHORTCUTS[k]; return s ? shortcutText(s, mac) : null; };
  const tip = (k: ShapeKind) => { const s = keys(k); return s ? `${name(k)} (${s})` : name(k); };
  const star = (k: ShapeKind) => {
    const on = favs.includes(k);
    const full = !on && favs.length >= FAV_TOOLS_MAX;
    const label = full ? t('tm.fav.full') : t(on ? 'tm.fav.remove' : 'tm.fav.add', { tool: name(k) });
    return (
      <button type="button" className={`tm-tfpin${on ? ' is-on' : ''}`} aria-pressed={on} disabled={full} aria-label={label} title={label}
        onClick={() => onFavs(on ? favs.filter((x) => x !== k) : [...favs, k])}>
        <Icon d={I.star} size={14} stroke={1.6} />
      </button>
    );
  };
  /** One tool row of a menu: icon, name, shortcut, star. */
  const row = (k: ShapeKind, close: () => void, key?: string) => (
    <div key={key ?? k} className="tm-tfrow">
      <button type="button" role="menuitemradio" aria-checked={tool === k} className={`tm-menu__item tm-toolrow${tool === k ? ' is-on' : ''}`}
        onClick={() => { pick(k); close(); }}>
        <Icon thin d={TOOL_ICON[k]} size={24} /><span className="tm-toolrow__name">{name(k)}</span>
        {keys(k) ? <kbd className="tm-toolrow__keys">{keys(k)}</kbd> : null}
      </button>
      {star(k)}
    </div>
  );
  const btn = (on: boolean, icon: ReactNode, label: string, onClick: () => void, extra = '') => (
    <button type="button" className={`tm-dt${on ? ' is-on' : ''}${extra}`} aria-pressed={on} aria-label={label} title={label} onClick={onClick}><Icon thin d={icon} size={24} /></button>
  );
  /** A rail button with a small arrow on its edge that opens its menu (like the reference). */
  const split = (key: string, main: ReactNode, menuLabel: string, menu: (close: () => void) => ReactNode, wide = false) => (
    <div key={key} className="tm-dtgroup">
      {main}
      <Pop label={menuLabel} btnClass="tm-dtmore" className={`tm-pop--side tm-pop--tools${wide ? ' tm-pop--wide' : ''}`} trigger={<Icon d={I.chevRight} size={9} stroke={2.4} />}>
        {menu}
      </Pop>
    </div>
  );
  const section = (g: ShapeGroup, close: () => void, heading: boolean) => {
    const list = sectionTools(g);
    if (!list.length) return null;
    const shut = p.collapsed.includes(g);
    return (
      <div key={g} className="tm-tfgroup" role="group" aria-label={t(`tm.sg.${g}` as MessageKey)}>
        {heading ? (
          <button type="button" className="tm-tfgroup__title tm-tfgroup__toggle" aria-expanded={!shut}
            onClick={() => p.onCollapsed(shut ? p.collapsed.filter((x) => x !== g) : [...p.collapsed, g])}>
            <span>{t(`tm.sg.${g}` as MessageKey)}</span><Icon d={shut ? I.chevDown : I.chevUp} size={12} stroke={2} />
          </button>
        ) : null}
        {shut ? null : list.map((k) => row(k, close))}
      </div>
    );
  };
  const notTool = !isShapeKind(tool) && tool !== 'measure' && tool !== 'zoom';
  const allHidden = p.hide.drawings && p.hide.indicators && p.hide.positions;
  const hideRow = (k: HideKey | 'all', on: boolean, close: () => void) => (
    <button key={k} type="button" role="menuitemcheckbox" aria-checked={on} className={`tm-menu__item tm-toolrow${on ? ' is-on' : ''}`} onClick={() => { p.onHide(k); close(); }}>
      <Icon thin d={on ? EYE_OFF : EYE} size={24} /><span className="tm-toolrow__name">{t(`tm.hide.${k}` as MessageKey)}</span>
    </button>
  );

  return (
    <div className={`tm-draw${p.folded ? ' is-folded' : ''}`}>
      {!p.folded ? (
        <div className="tm-draw__list" role="toolbar" aria-orientation="vertical" aria-label={t('tm.draw.label')}>
          {split('cursors', btn(notTool, CURSOR_ICON[p.cursor], t(`tm.cur.${p.cursor}` as MessageKey), () => { p.onCursor(p.cursor); onTool('cross'); }),
            t('tm.rail.cursors'), (close) => (
              <div className="tm-tools" role="menu">
                <div className="tm-tfgroup">
                  <div className="tm-tfgroup__title">{t('tm.rail.cursors')}</div>
                  {CURSORS.map((c) => (
                    <button key={c} type="button" role="menuitemradio" aria-checked={p.cursor === c} className={`tm-menu__item tm-toolrow${p.cursor === c ? ' is-on' : ''}`}
                      onClick={() => { p.onCursor(c); onTool('cross'); close(); }}>
                      <Icon thin d={CURSOR_ICON[c]} size={24} /><span className="tm-toolrow__name">{t(`tm.cur.${c}` as MessageKey)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          {RAIL.map((r) => {
            const cur = last[r.key] && isShapeKind(last[r.key]) ? last[r.key]! : r.first;
            const inRail = isShapeKind(tool) && railOf(tool) === r.key;
            const shown = inRail ? (tool as ShapeKind) : cur;
            return split(r.key, (
              <button type="button" className={`tm-dt${inRail ? ' is-on' : ''}`} aria-pressed={inRail} aria-label={tip(shown)} title={tip(shown)} onClick={() => pick(shown)}>
                <Icon thin d={TOOL_ICON[shown]} size={24} />
              </button>
            ), t(`tm.rail.${r.key}` as MessageKey), (close) => (
              <div className="tm-tools" role="menu">{r.sections.map((g) => section(g, close, true))}</div>
            ));
          })}
          {split('emoji', btn(tool === 'emoji' || tool === 'icon', tool === 'icon' ? <path d={CHART_ICONS[p.chartIcon]} /> : TOOL_ICON.emoji, t('tm.rail.emoji'), () => onTool(tool === 'icon' ? 'icon' : 'emoji')), t('tm.rail.emoji'), (close) => (
            <div className="tm-tools" role="menu">
              <div className="tm-tfgroup__title">{t('tm.sg.emoji')}</div>
              <div className="tm-stickers">
                {STICKERS.map((s) => (
                  <button key={s} type="button" role="menuitemradio" aria-checked={p.sticker === s && tool === 'emoji'} className={`tm-sticker${p.sticker === s ? ' is-on' : ''}`}
                    onClick={() => { p.onSticker(s); onTool('emoji'); close(); }}>{s}</button>
                ))}
              </div>
              <div className="tm-tfgroup__title">{t('tm.st.icon')}</div>
              <div className="tm-stickers">
                {CHART_ICON_NAMES.map((n) => (
                  <button key={n} type="button" role="menuitemradio" aria-checked={p.chartIcon === n && tool === 'icon'} aria-label={n} title={n}
                    className={`tm-sticker${p.chartIcon === n && tool === 'icon' ? ' is-on' : ''}`} onClick={() => { p.onChartIcon(n); onTool('icon'); close(); }}>
                    <Icon thin d={<path d={CHART_ICONS[n]} />} size={22} />
                  </button>
                ))}
              </div>
            </div>
          ))}
          <span className="tm-draw__sep" />
          {p.onAutoDraw ? btn(false, AI_ICON, t('tm.ai.btn'), p.onAutoDraw) : null}
          {btn(tool === 'measure', I.ruler, t('tm.tool.ruler'), () => onTool(tool === 'measure' ? 'cross' : 'measure'))}
          {btn(tool === 'zoom', I.zoomIn, t('tm.tool.zoom'), () => onTool(tool === 'zoom' ? 'cross' : 'zoom'))}
          <span className="tm-draw__sep" />
          {split('magnet', btn(p.magnet, p.magnetMode === 'strong' ? MAGNET_STRONG : I.magnet, t(p.magnetMode === 'strong' ? 'tm.mag.strong' : 'tm.mag.weak'), p.onMagnet),
            t('tm.mag.menu'), (close) => (
              <div className="tm-tools" role="menu">
                {(['weak', 'strong'] as const).map((m) => (
                  <button key={m} type="button" role="menuitemradio" aria-checked={p.magnet && p.magnetMode === m} className={`tm-menu__item tm-toolrow${p.magnet && p.magnetMode === m ? ' is-on' : ''}`}
                    onClick={() => { p.onMagnetMode(m); if (!p.magnet) p.onMagnet(); close(); }}>
                    <Icon thin d={m === 'strong' ? MAGNET_STRONG : I.magnet} size={24} /><span className="tm-toolrow__name">{t(`tm.mag.${m}` as MessageKey)}</span>
                  </button>
                ))}
                <button type="button" role="menuitemcheckbox" aria-checked={p.snapInd} className={`tm-menu__item tm-toolrow${p.snapInd ? ' is-on' : ''}`} onClick={() => { p.onSnapInd(); close(); }}>
                  <Icon thin d={SNAP_IND} size={24} /><span className="tm-toolrow__name">{t('tm.mag.ind')}</span>
                </button>
              </div>
            ))}
          {btn(p.keep, KEEP, t('tm.draw.keep'), p.onKeep)}
          {btn(p.lockAll, p.lockAll ? LOCK : UNLOCK, t(p.lockAll ? 'tm.draw.unlockAll' : 'tm.draw.lockAll'), p.onLockAll)}
          {split('hide', btn(p.hide.drawings, p.hide.drawings ? EYE_OFF : EYE, t(p.hide.drawings ? 'tm.draw.showAll' : 'tm.draw.hideAll'), () => p.onHide('drawings')),
            t('tm.hide.menu'), (close) => (
              <div className="tm-tools" role="menu">
                {hideRow('drawings', p.hide.drawings, close)}{hideRow('indicators', p.hide.indicators, close)}
                {hideRow('positions', p.hide.positions, close)}{hideRow('all', allHidden, close)}
              </div>
            ))}
          {p.sync !== null ? btn(p.sync, SYNC, t(p.sync ? 'tm.draw.syncOff' : 'tm.draw.syncOn'), p.onSync) : null}
          <span className="tm-draw__sep" />
          <RemovePop counts={p.counts} symbol={p.symbol} onRemove={p.onRemove} />
          <span className="tm-draw__sep" />
          <ToolSearch recent={p.recent} name={name} keys={keys} tool={tool} onPick={pick} />
          {btn(false, TREE, t('tm.cm.tree'), p.onTree)}
          <span className="tm-draw__sep" />
          <button type="button" className={`tm-dt${p.favBar && favs.length ? ' is-on' : ''}`} aria-pressed={p.favBar} disabled={!favs.length}
            aria-label={t(favs.length ? (p.favBar ? 'tm.fav.barHide' : 'tm.fav.barShow') : 'tm.fav.barNone')} title={t(favs.length ? (p.favBar ? 'tm.fav.barHide' : 'tm.fav.barShow') : 'tm.fav.barNone')} onClick={p.onFavBar}>
            <Icon thin d={I.star} size={24} />
          </button>
        </div>
      ) : null}
      <button type="button" className="tm-draw__fold" aria-expanded={!p.folded} aria-label={t(p.folded ? 'tm.draw.show' : 'tm.draw.hide')} title={t(p.folded ? 'tm.draw.show' : 'tm.draw.hide')} onClick={p.onFold}>
        <Icon d={p.folded ? I.chevRight : I.chevLeft} size={12} stroke={2.4} />
      </button>
    </div>
  );
}

/** Remove drawings / indicators / everything, each asked once more before it happens. */
function RemovePop({ counts, symbol, onRemove }: { counts: { drawings: number; indicators: number }; symbol: string; onRemove: (k: RemoveKey) => void }) {
  const { t } = useUI();
  const [ask, setAsk] = useState<RemoveKey | null>(null);
  const n = (k: RemoveKey) => (k === 'drawings' ? counts.drawings : k === 'indicators' ? counts.indicators : counts.drawings + counts.indicators);
  return (
    <Pop label={t('tm.rm.menu')} btnClass="tm-dt" className="tm-pop--side tm-pop--tools" trigger={<Icon thin d={I.trash} size={24} />} onClosed={() => setAsk(null)}>
      {(close) => ask ? (
        <div className="tm-ask" role="alertdialog" aria-label={t(`tm.rm.${ask}` as MessageKey)}>
          <p>{t(`tm.rm.ask.${ask}` as MessageKey, { n: String(n(ask)), symbol })}</p>
          <div className="tm-ask__row">
            <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => setAsk(null)}>{t('tm.draw.cancel')}</button>
            <button type="button" className="tm-btn tm-btn--sell tm-btn--sm" onClick={() => { onRemove(ask); close(); }}>{t(`tm.rm.${ask}` as MessageKey)}</button>
          </div>
        </div>
      ) : (
        <div className="tm-tools" role="menu">
          {(['drawings', 'indicators', 'all'] as const).map((k) => (
            <button key={k} type="button" role="menuitem" className="tm-menu__item tm-toolrow" disabled={!n(k)} onClick={() => setAsk(k)}>
              <Icon thin d={I.trash} size={24} /><span className="tm-toolrow__name">{t(`tm.rm.${k}` as MessageKey)}</span><span className="tm-toolrow__keys">{n(k)}</span>
            </button>
          ))}
        </div>
      )}
    </Pop>
  );
}

/** Find a drawing tool by name; the recent tools show while nothing is typed. ↑/↓ move, Enter picks. */
function ToolSearch({ recent, name, keys, tool, onPick }: { recent: readonly ShapeKind[]; name: (k: ShapeKind) => string; keys: (k: ShapeKind) => string | null; tool: Tool; onPick: (k: ShapeKind) => void }) {
  const { t } = useUI();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => (q.trim() ? searchTools(q, name) : [...recent]), [q, recent, name]);
  const go = (k: ShapeKind | undefined, close: () => void) => { if (!k) return; onPick(k); close(); };
  return (
    <Pop label={t('tm.tsearch.open')} btnClass="tm-dt" className="tm-pop--side tm-pop--tools tm-pop--search" trigger={<Icon thin d={I.search} size={24} />} onClosed={() => { setQ(''); setAt(0); }}>
      {(close) => (
        <div className="tm-tsearch">
          <FocusOnOpen target={input} />
          <input ref={input} className="tm-tsearch__input" type="search" maxLength={40} value={q} placeholder={t('tm.tsearch.placeholder')} aria-label={t('tm.tsearch.placeholder')}
            role="combobox" aria-expanded="true" aria-controls="tm-tsearch-list" aria-activedescendant={list[at] ? `tm-ts-${list[at]}` : undefined}
            onChange={(e) => { setQ(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(list.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); go(list[at], close); }
            }} />
          {!q.trim() ? <div className="tm-tfgroup__title">{t('tm.tsearch.recent')}</div> : null}
          <ul id="tm-tsearch-list" className="tm-tsearch__list" role="listbox" aria-label={t('tm.tsearch.results')}>
            {list.map((k, i) => (
              <li key={k} id={`tm-ts-${k}`} role="option" aria-selected={i === at}>
                <button type="button" tabIndex={-1} className={`tm-menu__item tm-toolrow${i === at ? ' is-hl' : ''}${tool === k ? ' is-on' : ''}`} onMouseEnter={() => setAt(i)} onClick={() => go(k, close)}>
                  <Icon thin d={TOOL_ICON[k]} size={24} /><span className="tm-toolrow__name">{name(k)}</span>{keys(k) ? <kbd className="tm-toolrow__keys">{keys(k)}</kbd> : null}
                </button>
              </li>
            ))}
          </ul>
          {!list.length ? <p className="tm-tsearch__empty">{t(q.trim() ? 'tm.tsearch.none' : 'tm.tsearch.noRecent')}</p> : null}
        </div>
      )}
    </Pop>
  );
}

/** Puts the keyboard in the search box once its menu is placed (the menu is invisible for its first frame). */
function FocusOnOpen({ target }: { target: RefObject<HTMLInputElement | null> }) {
  useEffect(() => { const id = requestAnimationFrame(() => requestAnimationFrame(() => target.current?.focus())); return () => cancelAnimationFrame(id); }, [target]);
  return null;
}

const KEEP = <><path d="M4.5 19.5l1-4 10-10 3 3-10 10z" /><path d="M13.5 7.5l3 3" /><path d="M17 18.5h5M19.5 16v5" /></>;
export const LOCK = <><rect x="5.5" y="10.5" width="13" height="9.5" rx="1.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14v2.5" /></>;
export const UNLOCK = <><rect x="5.5" y="10.5" width="13" height="9.5" rx="1.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.8-1.2M12 14v2.5" /></>;
export const EYE = <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" /><circle cx="12" cy="12" r="2.8" /></>;
export const EYE_OFF = <><path d="M2.5 12s3.5-6 9.5-6c2 0 3.6.6 4.9 1.4M21.5 12s-3.5 6-9.5 6c-2 0-3.6-.6-4.9-1.4" /><path d="M4.5 19.5l15-15" /></>;
const MAGNET_STRONG = <><path d="M5.5 4.5v7.5a6.5 6.5 0 0 0 13 0V4.5h-4V12a2.5 2.5 0 0 1-5 0V4.5z" /><path d="M5.5 8.5h4M14.5 8.5h4" /><path d="M10.5 1.5l-1 2.5h2l-1 2.5" /></>;
const SNAP_IND = <><path d="M3 17c3-1 4-8 8-8s5 6 10 4" /><circle cx="11" cy="9" r="2.2" /><path d="M11 13v7M8.5 18l2.5 2.5 2.5-2.5" /></>;
const SYNC = <><path d="M4.5 10a7.5 7.5 0 0 1 13.4-3.5M19.5 14a7.5 7.5 0 0 1-13.4 3.5" /><path d="M18 3v4h-4M6 21v-4h4" /></>;
const TREE = <><rect x="3.5" y="4" width="6" height="4.5" rx="1" /><rect x="12.5" y="10" width="8" height="4" rx="1" /><rect x="12.5" y="16" width="8" height="4" rx="1" /><path d="M6.5 8.5V18h6M6.5 12h6" /></>;
/** The six cursors, drawn for Helogen. */
export const CURSOR_ICON: Record<Cursor, ReactNode> = {
  cross: <path d="M12 3.5v7M12 13.5v7M3.5 12h7M13.5 12h7" />,
  dot: <><circle cx="12" cy="12" r="2.6" /><circle cx="12" cy="12" r="0.6" /></>,
  arrow: <path d="M6.5 3.5v15l4-4 3 6.5 2.5-1.2-3-6.3h5.5z" />,
  demo: <><path d="M6.5 3.5v13l3.5-3.5 2.5 5.5 2-1-2.5-5.3h4.8z" /><path d="M16 4.5a5 5 0 0 1 3.5 4.5M17.5 2a8 8 0 0 1 4.5 6.5" /></>,
  magic: <><path d="M4 20L15.5 8.5" /><path d="M14 7l3 3" /><path d="M18 2.5v3M16.5 4h3M20.5 9v2.5M19.2 10.2h2.6M10 3v2M9 4h2" /></>,
  eraser: <><path d="M9 20.5l-5.5-5.5 10-10 7 7-8.5 8.5z" /><path d="M9 20.5h11M8.5 9.5l7 7" /></>,
};
