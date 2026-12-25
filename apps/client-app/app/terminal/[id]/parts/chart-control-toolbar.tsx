'use client';
// Chart control toolbar (reference layout, left to right): add symbol, 1m 5m 15m and more frames, chart type,
// indicators, workspace layout, bar replay, undo, redo; on the right the order-panel switch, Save with its list,
// new price alert, screenshot, full screen, then Sell | spread | Buy and the order-panel chevron (owner's screenshot).
import type { ReactNode } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { tfLabel } from '@/app/_chart/price-chart';
import { FRAME_GROUPS } from '@helogen/market/frames';
import { TF_PINS_MAX, CHART_TYPES, type ChartType } from '@/lib/terminal/config';
import { GRIDS, gridCount, type GridId, type SyncOpts } from '@/lib/terminal/workspace';
import { Icon, I } from './icons';
import { Pop } from './pop';

/** Grids from fewest charts to most (Object.keys would put the number-like ids first). */
const GRID_ORDER: GridId[] = ['1', '2v', '2h', '3v', '3h', '4', '6', '8', '9', '12', '16'];
/** A small picture of a grid: its cells as squares. */
function gridIcon(g: GridId): ReactNode {
  const [c, r] = GRIDS[g];
  const w = 18 / c, h = 18 / r;
  return <>{Array.from({ length: c * r }, (_, i) => <rect key={i} x={3 + (i % c) * w + 0.6} y={3 + Math.floor(i / c) * h + 0.6} width={w - 1.2} height={h - 1.2} rx={0.8} />)}</>;
}
type ShotHow = 'download' | 'copy' | 'link' | 'tab' | 'x';
const SHOT_ITEMS: readonly { how: ShotHow; icon: ReactNode; key: MessageKey; link: boolean }[] = [
  { how: 'download', icon: I.deposit, key: 'tm.snap.download', link: false },
  { how: 'copy', icon: I.square, key: 'tm.snap.copy', link: false },
  { how: 'link', icon: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>, key: 'tm.snap.link', link: true },
  { how: 'tab', icon: I.external, key: 'tm.snap.tab', link: true },
  { how: 'x', icon: <path d="M4 4l16 16M20 4L4 20" />, key: 'tm.snap.x', link: true },
];
const TYPE_ICON: Record<ChartType, ReactNode> = {
  candles: I.candles, bars: I.bars, line: I.line,
  hollow: <><path d="M8 3v4M8 16v5M16 3v6M16 15v6" /><rect x="5.5" y="7" width="5" height="9" rx="1" /><rect x="13.5" y="9" width="5" height="6" rx="1" fill="currentColor" /></>,
  area: <><path d="M3 17l5-6 4 3 8-9" /><path d="M3 17l5-6 4 3 8-9V21H3z" fill="currentColor" fillOpacity="0.25" stroke="none" /></>,
  baseline: <><path d="M3 12h18" strokeDasharray="2 2" /><path d="M3 15l4-6 4 5 4-8 6 9" /></>,
  heikin: <><path d="M8 4v16M16 4v16" /><rect x="5.5" y="8" width="5" height="7" rx="1" /><rect x="13.5" y="6" width="5" height="6" rx="1" /><path d="M10.5 11.5h3" /></>,
  renko: <><rect x="3" y="14" width="5" height="5" /><rect x="8" y="9" width="5" height="5" /><rect x="13" y="4" width="5" height="5" /></>,
  kagi: <path d="M5 20V9h5v7h5V5h4" />,
  pnf: <><path d="M4 5l4 4M8 5l-4 4M4 11l4 4M8 11l-4 4" /><circle cx="16" cy="9" r="2" /><circle cx="16" cy="15" r="2" /></>,
  range: <><path d="M7 4v14M17 8v12" /><rect x="5" y="7" width="4" height="8" /><rect x="15" y="10" width="4" height="8" /></>,
  linebreak: <><rect x="3" y="12" width="5" height="7" /><rect x="9" y="7" width="5" height="9" /><rect x="15" y="4" width="5" height="6" /></>,
};

/** Open layout: a folder (reference menu). */
const FOLDER = <path d="M3.5 6.5h6l2 2h9v10h-17z" />;

export function ChartControlToolbar(p: {
  tf: number; onTf: (tf: number) => void; pins: readonly number[]; onPins: (v: number[]) => void; type: ChartType; onType: (t: ChartType) => void;
  indCount: number; onIndicators: (() => void) | null;
  onAdd: () => void; replayOn: boolean; onReplay: () => void; replayAllowed: boolean;
  canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void;
  panelOn: boolean; onPanel: () => void;
  /** Multi-chart grid (null: off). */
  grid: GridId | null; onGrid: (g: GridId) => void; sync: SyncOpts; onSync: (s: SyncOpts) => void;
  saved: readonly { id: string; name: string }[]; active: string; onSave: () => void; onSaveNew: (() => void) | null; onManage: (() => void) | null;
  onLoad: (id: string) => void; onDelete: ((id: string) => void) | null; onReset: () => void;
  /** Server layouts (reference menu): the name shown on the Save button, whether anything changed since the last save,
   *  Make a copy and Rename (null: off). */
  layoutName?: string | null; dirty?: boolean; onCopy?: (() => void) | null; onRenameLayout?: (() => void) | null;
  onAlert: (() => void) | null;
  /** Snapshot menu: what each item does (null: the item is off). */
  onShot: ((how: 'download' | 'copy' | 'link' | 'tab' | 'x') => void) | null; share: boolean; full: boolean; onFull: () => void;
  /** Live prices for the one-click strip; null hides it (no prices or the market is not tradable). */
  quick: { bid: string; ask: string; spread: string; tradable: boolean; busy?: boolean; oneClick?: { volume: string; onVolume: (v: string) => void } } | null; onSide: (s: 'buy' | 'sell') => void;
}) {
  const { t } = useUI();
  const moreOn = !p.pins.includes(p.tf);
  const pinned = [...p.pins].sort((a, b) => a - b);
  return (
    <div className="tm-ctl" role="toolbar" aria-label={t('tm.ctl.label')}>
      <button type="button" className="tm-ib" aria-label={t('tm.cmp.tip')} title={t('tm.cmp.tip')} onClick={p.onAdd}><Icon thin d={I.plusCircle} size={24} /></button>
      <span className="tm-sep" />
      {pinned.map((m) => (
        <button key={m} type="button" className={`tm-tf${p.tf === m ? ' is-on' : ''}`} aria-pressed={p.tf === m} onClick={() => p.onTf(m)}>{tfLabel(m)}</button>
      ))}
      <Pop label={t('tm.tf.more')} btnClass={`tm-tf tm-tf--more${moreOn ? ' is-sel' : ''}`} className="tm-pop--tf" trigger={<>{moreOn ? tfLabel(p.tf) : null}<Icon thin d={I.chevDown} size={16} /></>}>
        {(close) => FRAME_GROUPS.map((g) => (
          <div key={g.id} className="tm-tfgroup" role="group" aria-label={t(`tm.tf.g.${g.id}` as MessageKey)}>
            <div className="tm-menu__title">{t(`tm.tf.g.${g.id}` as MessageKey)}</div>
            {g.frames.map((m) => {
              const pin = p.pins.includes(m);
              const full = !pin && p.pins.length >= TF_PINS_MAX;
              const pinLabel = t(pin ? 'tm.tf.unpin' : 'tm.tf.pin', { tf: tfLabel(m) });
              return (
                <div key={m} className="tm-tfrow">
                  <button type="button" role="menuitemradio" aria-checked={p.tf === m} className={`tm-menu__item${p.tf === m ? ' is-on' : ''}`} onClick={() => { p.onTf(m); close(); }}>{tfLabel(m)}</button>
                  <button type="button" className={`tm-tfpin${pin ? ' is-on' : ''}`} aria-pressed={pin} aria-label={pinLabel} title={full ? t('tm.tf.pinFull', { n: String(TF_PINS_MAX) }) : pinLabel} disabled={full}
                    onClick={() => p.onPins(pin ? p.pins.filter((x) => x !== m) : [...p.pins, m])}><Icon thin d={I.star} size={16} /></button>
                </div>
              );
            })}
          </div>
        ))}
      </Pop>
      <span className="tm-sep" />
      <Pop label={t('tm.type')} trigger={<Icon thin d={TYPE_ICON[p.type]} size={24} />}>
        {(close) => CHART_TYPES.map((c) => (
          <button key={c} type="button" role="menuitemradio" aria-checked={p.type === c} className={`tm-menu__item${p.type === c ? ' is-on' : ''}`} onClick={() => { p.onType(c); close(); }}>
            <Icon thin d={TYPE_ICON[c]} size={18} />{t(`tm.type.${c}` as MessageKey)}
          </button>
        ))}
      </Pop>
      <span className="tm-sep" />
      {p.onIndicators ? <button type="button" className={`tm-ib tm-ib--text${p.indCount ? ' is-on' : ''}`} aria-haspopup="dialog" aria-label={t('tm.indicators')} title={t('tm.indicators')} onClick={p.onIndicators}>
        <Icon thin d={I.fx} size={24} /><span>{t('tm.indicators')}</span>{p.indCount ? <span className="tm-badge">{p.indCount}</span> : null}
      </button> : null}
      <span className="tm-sep" />
      {p.replayAllowed ? (
        <button type="button" className={`tm-ib${p.replayOn ? ' is-on' : ''}`} aria-pressed={p.replayOn} aria-label={t('tm.replay')} title={t('tm.replay')} onClick={p.onReplay}><Icon thin d={I.replay} size={24} /></button>
      ) : null}
      <span className="tm-sep" />
      <button type="button" className="tm-ib" aria-label={t('tm.undo')} title={t('tm.undo')} disabled={!p.canUndo} onClick={p.onUndo}><Icon thin d={I.undo} size={24} /></button>
      <button type="button" className="tm-ib" aria-label={t('tm.redo')} title={t('tm.redo')} disabled={!p.canRedo} onClick={p.onRedo}><Icon thin d={I.redo} size={24} /></button>

      <span className="tm-ctl__gap" />
      {p.grid ? (
        <Pop label={t('tm.grid.label')} title={t('tm.grid.label')} className="tm-pop--grid" trigger={<Icon thin d={gridIcon(p.grid)} size={24} />}>
          {() => (<>
            <div className="tm-tfgroup__title">{t('tm.grid.label')}</div>
            <div className="tm-grids" role="radiogroup" aria-label={t('tm.grid.label')}>
              {GRID_ORDER.map((g) => (
                <button key={g} type="button" role="radio" aria-checked={p.grid === g} className={`tm-ib${p.grid === g ? ' is-on' : ''}`}
                  aria-label={gridCount(g) === 1 ? t('tm.grid.one') : t('tm.grid.n', { n: String(gridCount(g)) })} title={gridCount(g) === 1 ? t('tm.grid.one') : t('tm.grid.n', { n: String(gridCount(g)) })} onClick={() => p.onGrid(g)}><Icon thin d={gridIcon(g)} size={24} /></button>
              ))}
            </div>
            <span className="tm-menu__sep" />
            <div className="tm-tfgroup__title">{t('tm.grid.sync')}</div>
            {(['symbol', 'tf', 'crosshair', 'time', 'drawings'] as const).map((k) => (
              <button key={k} type="button" role="menuitemcheckbox" aria-checked={p.sync[k]} className="tm-menu__item" onClick={() => p.onSync({ ...p.sync, [k]: !p.sync[k] })}>
                <span className="tm-check" aria-hidden="true">{p.sync[k] ? <Icon thin d={I.check} size={14} stroke={2.2} /> : null}</span>{t(`tm.grid.sync.${k}` as MessageKey)}
              </button>
            ))}
          </>)}
        </Pop>
      ) : null}
      <button type="button" className="tm-ib tm-ib--text tm-savebtn" onClick={p.onSave} title={p.onManage ? t('tm.lay.saveHint') : t('tm.save.hint')}>{p.layoutName ?? t('ht.save')}</button>
      {p.onManage ? (
        <Pop label={t('tm.lay.menu')} align="end" trigger={<Icon thin d={I.chevDown} size={18} />}>
          {(close) => (
            <div className="tm-laymenu" role="menu">
              <button type="button" role="menuitem" className="tm-menu__item" disabled={!p.dirty} onClick={() => { p.onSave(); close(); }}><span>{t('tm.lay.saveItem')}</span><kbd>Ctrl + S</kbd></button>
              {p.onCopy ? <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { p.onCopy!(); close(); }}><span>{t('tm.lay.copyItem')}</span></button> : null}
              <button type="button" role="menuitem" className="tm-menu__item" disabled={!p.onRenameLayout} onClick={() => { p.onRenameLayout?.(); close(); }}><span>{t('tm.lay.renameItem')}</span></button>
              <span className="tm-menu__sep" />
              <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { p.onManage!(); close(); }}><Icon thin d={FOLDER} size={20} /><span>{t('tm.lay.open')}</span><kbd>{t('tm.lay.dotKey')}</kbd></button>
            </div>
          )}
        </Pop>
      ) : <Pop label={t('tm.save.list')} align="end" trigger={<Icon thin d={I.chevDown} size={18} />}>
        {(close) => (
          <>
            {p.onSaveNew ? <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { p.onSaveNew!(); close(); }}><Icon thin d={I.plus} size={18} />{t('tm.lay.saveNew')}</button> : null}
            {p.onManage ? <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { p.onManage!(); close(); }}><Icon thin d={I.layout} size={18} />{t('tm.lay.open')}</button> : null}
            {p.onSaveNew || p.onManage ? <span className="tm-menu__sep" /> : null}
            {p.saved.length ? p.saved.slice(0, 10).map((s) => (
              <span key={s.id} className="tm-menu__row">
                <button type="button" role="menuitemradio" aria-checked={s.id === p.active} className={`tm-menu__item${s.id === p.active ? ' is-on' : ''}`} onClick={() => { p.onLoad(s.id); close(); }}>{s.name}</button>
                {p.onDelete ? <button type="button" className="tm-ib tm-ib--sm" aria-label={t('tm.save.delete', { name: s.name })} title={t('tm.save.delete', { name: s.name })} onClick={() => p.onDelete!(s.id)}><Icon thin d={I.trash} size={15} /></button> : null}
              </span>
            )) : <p className="tm-menu__note">{t('tm.save.none')}</p>}
            <button type="button" role="menuitem" className="tm-menu__item tm-menu__foot" onClick={() => { p.onReset(); close(); }}>{t('tm.save.reset')}</button>
          </>
        )}
      </Pop>}
      <span className="tm-sep" />
      {p.onAlert ? <button type="button" className="tm-ib" aria-label={t('tm.alert.add')} title={t('tm.alert.add')} onClick={p.onAlert}><Icon thin d={I.alarmAdd} size={24} /></button> : null}
      {p.onShot ? (
        <Pop label={t('tm.snap.label')} title={t('tm.snap.label')} align="end" trigger={<Icon thin d={I.camera} size={24} />}>
          {(close) => (<>
            <div className="tm-tfgroup__title">{t('tm.snap.label')}</div>
            {SHOT_ITEMS.filter((x) => p.share || !x.link).map((x) => (
              <button key={x.how} type="button" role="menuitem" className="tm-menu__item" onClick={() => { p.onShot!(x.how); close(); }}><Icon thin d={x.icon} size={18} />{t(x.key)}</button>
            ))}
          </>)}
        </Pop>
      ) : null}
      <span className="tm-sep" />
      <button type="button" className="tm-ib" aria-label={t(p.full ? 'tm.full.exit' : 'tm.full')} title={t(p.full ? 'tm.full.exit' : 'tm.full')} onClick={p.onFull}><Icon thin d={p.full ? I.fullExit : I.full} size={24} /></button>
      {p.quick ? (
        <>
          <span className="tm-sep" />
          <span className="tm-quick" role="group" aria-label={t('tm.quick')}>
            <button type="button" className="tm-quick__sell" disabled={!p.quick.tradable || p.quick.busy} onClick={() => p.onSide('sell')} title={t('ht.sell')}><span>{t('ht.sell')}</span> <b className="tm-num">{p.quick.bid}</b></button>
            {p.quick.oneClick ? (
              <input className="tm-quick__vol tm-num" inputMode="decimal" maxLength={6} aria-label={t('tm.quick.volume')} title={t('tm.quick.volume')}
                value={p.quick.oneClick.volume} onChange={(e) => p.quick?.oneClick?.onVolume(e.target.value.replace(/[^0-9.]/g, '').slice(0, 6))} />
            ) : <span className="tm-quick__spread tm-num" title={t('ht.spread')}>{p.quick.spread}</span>}
            <button type="button" className="tm-quick__buy" disabled={!p.quick.tradable || p.quick.busy} onClick={() => p.onSide('buy')} title={t('ht.buy')}><span>{t('ht.buy')}</span> <b className="tm-num">{p.quick.ask}</b></button>
          </span>
        </>
      ) : null}
      <button type="button" className="tm-ib" aria-pressed={p.panelOn} aria-label={t(p.panelOn ? 'tm.panel.hide' : 'tm.panel.show')} title={t(p.panelOn ? 'tm.panel.hide' : 'tm.panel.show')} onClick={p.onPanel}><Icon thin d={p.panelOn ? I.chevRight : I.chevLeft} size={24} /></button>
    </div>
  );
}
