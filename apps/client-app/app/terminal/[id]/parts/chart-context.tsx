'use client';
// Chart menus (owner's brief 2026-12-14, reference screenshots): the right-click menu of the chart background, the
// time-scale menu (Reset time scale, Time zone, Session breaks, More settings) and the Object tree (every drawing,
// indicator and script on the chart, with show/hide and remove). Orders from here only open the order panel with
// the price filled in: the order is still placed only from the panel.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { studyTitle, type Study } from '@/lib/terminal/studies';
import { cleanName, type Shape } from '@/lib/terminal/shapes';
import { TIME_ZONES, type TimeZone } from '@/lib/terminal/config';
import { Icon, I } from './icons';
import { Modal } from './modal';
import { stLabel, EYE, EYE_OFF, LOCK, UNLOCK } from './chart-drawing-toolbar';

const PENCIL = <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" />;
import { TOOL_ICON } from './tool-icons';

/** A menu at the pointer: kept on screen, closes on Esc or a press outside, focus on its first item. */
export function CtxMenu({ x, y, label, onClose, children, className = '' }: { x: number; y: number; label: string; onClose: () => void; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  // The latest onClose: the page draws again on every price, and a new onClose each time must not re-run the effect
  // below (it moved focus back to the first item and set up its listeners again while the menu was open).
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const el = box.current;
    if (el) {
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      setAt({ left: Math.max(4, Math.min(x, vw - el.offsetWidth - 4)), top: Math.max(4, Math.min(y, vh - el.offsetHeight - 4)) });
      el.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    }
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) close.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [x, y]);
  return <div ref={box} className={`tm-menu tm-ctx ${className}`} role="menu" aria-label={label} style={{ position: 'fixed', left: at.left, top: at.top }}>{children}</div>;
}

const Item = ({ icon, text, hint, onClick, disabled = false, checked }: { icon?: ReactNode; text: string; hint?: string; onClick: () => void; disabled?: boolean; checked?: boolean }) => (
  <button type="button" role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={checked} className="tm-menu__item" disabled={disabled} onClick={onClick}>
    <span className="tm-ctx__icon">{checked !== undefined ? (checked ? <Icon d={I.check} size={16} stroke={2} /> : null) : icon ? <Icon d={icon} size={18} /> : null}</span>
    <span className="tm-ctx__text">{text}</span>{hint ? <small className="tm-ctx__hint">{hint}</small> : null}
  </button>
);
const Sep = () => <span className="tm-menu__sep" role="separator" />;
const RESET = <path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" />;
const VLINE = <><path d="M12 3v18" strokeDasharray="3 2" /><path d="M8 7h8" /></>;
const TREE = <><rect x="3" y="4" width="7" height="5" rx="1" /><rect x="14" y="15" width="7" height="5" rx="1" /><path d="M6.5 9v8.5H14" /></>;

export interface ChartMenuProps {
  x: number; y: number; price: string; symbol: string; onClose: () => void;
  onReset: () => void; onCopy: () => void; onPaste: () => void;
  onAlert: (() => void) | null;
  /** Opens the order panel at this price as a pending order (null: pending orders are off or the market is not tradable). */
  onOrder: ((side: 'buy' | 'sell') => void) | null;
  /** The pending kind each side would be at this price ('limit' | 'stop'). */
  kinds: { sell: 'limit' | 'stop'; buy: 'limit' | 'stop' } | null;
  locked: boolean; onLock: () => void; onTable: () => void; onTree: () => void;
  studies: number; onRemoveStudies: () => void; drawings: number; onRemoveDrawings: () => void; onSettings: () => void;
}
export function ChartMenu(p: ChartMenuProps) {
  const { t } = useUI();
  const run = (f: () => void) => () => { f(); p.onClose(); };
  return (
    <CtxMenu x={p.x} y={p.y} label={t('tm.cm.label')} onClose={p.onClose}>
      <Item icon={RESET} text={t('tm.cm.reset')} hint="Alt+R" onClick={run(p.onReset)} />
      <Sep />
      <Item icon={I.square} text={t('tm.cm.copy', { price: p.price })} onClick={run(p.onCopy)} />
      <Item icon={I.edit} text={t('tm.cm.paste')} onClick={run(p.onPaste)} />
      <Sep />
      {p.onAlert ? <Item icon={I.alarmAdd} text={t('tm.cm.alert', { symbol: p.symbol, price: p.price })} onClick={run(p.onAlert)} /> : null}
      {p.onOrder && p.kinds ? <>
        <Item icon={I.down} text={t(`tm.cm.sell.${p.kinds.sell}` as MessageKey, { symbol: p.symbol, price: p.price })} onClick={run(() => p.onOrder!('sell'))} />
        <Item icon={I.up} text={t(`tm.cm.buy.${p.kinds.buy}` as MessageKey, { symbol: p.symbol, price: p.price })} onClick={run(() => p.onOrder!('buy'))} />
      </> : null}
      <Sep />
      <Item icon={VLINE} text={t(p.locked ? 'tm.cm.unlockLine' : 'tm.cm.lockLine')} onClick={run(p.onLock)} />
      <Item icon={I.grid} text={t('tm.cm.table')} onClick={run(p.onTable)} />
      <Item icon={TREE} text={t('tm.cm.tree')} onClick={run(p.onTree)} />
      <Sep />
      <Item icon={I.trash} text={t('tm.cm.removeStudies', { n: String(p.studies) })} disabled={!p.studies} onClick={run(p.onRemoveStudies)} />
      <Item icon={I.trash} text={t('tm.cm.removeDrawings', { n: String(p.drawings) })} disabled={!p.drawings} onClick={run(p.onRemoveDrawings)} />
      <Sep />
      <Item icon={I.gear} text={t('tm.cm.settings')} onClick={run(p.onSettings)} />
    </CtxMenu>
  );
}

/** Time scale menu. */
export function TimeMenu({ x, y, tz, onTz, breaks, onBreaks, onReset, onMore, onClose }: {
  x: number; y: number; tz: TimeZone; onTz: (z: TimeZone) => void; breaks: boolean; onBreaks: () => void; onReset: () => void; onMore: () => void; onClose: () => void;
}) {
  const { t } = useUI();
  const [zones, setZones] = useState(false);
  const zoneName = (z: TimeZone) => (z === 'local' ? t('tm.tz.local') : z === 'UTC' ? 'UTC' : z.replace(/_/g, ' ').replace(/^.*\//, ''));
  return (
    <CtxMenu x={x} y={y} label={t('tm.tm.label')} onClose={onClose}>
      {!zones ? <>
        <Item icon={RESET} text={t('tm.tm.reset')} onClick={() => { onReset(); onClose(); }} />
        <Sep />
        <button type="button" role="menuitem" aria-haspopup="menu" className="tm-menu__item" onClick={() => setZones(true)}>
          <span className="tm-ctx__icon"><Icon d={I.calendar} size={18} /></span><span className="tm-ctx__text">{t('tm.tm.zone')}</span><small className="tm-ctx__hint">{zoneName(tz)} ›</small>
        </button>
        <Item text={t('tm.tm.breaks')} checked={breaks} onClick={() => { onBreaks(); onClose(); }} />
        <Sep />
        <Item icon={I.gear} text={t('tm.tm.more')} onClick={() => { onMore(); onClose(); }} />
      </> : <>
        <button type="button" className="tm-menu__item" onClick={() => setZones(false)}><span className="tm-ctx__icon"><Icon d={I.chevLeft} size={16} /></span>{t('tm.tm.zone')}</button>
        <Sep />
        {TIME_ZONES.map((z) => <Item key={z} text={zoneName(z)} hint={z === 'local' || z === 'UTC' ? undefined : z} checked={tz === z} onClick={() => { onTz(z); onClose(); }} />)}
      </>}
    </CtxMenu>
  );
}

/** Object tree: what is on this chart. */
export function ObjectTree({ shapes, studies, scripts, onShape, onStudy, onScript, onClose }: {
  shapes: readonly Shape[]; studies: readonly Study[]; scripts: readonly { id: string; name: string }[];
  onShape: (id: string, action: 'toggle' | 'remove' | 'lock' | 'select' | { rename: string }) => void; onStudy: (id: string, action: 'hide' | 'remove') => void; onScript: (id: string) => void; onClose: () => void;
}) {
  const { t } = useUI();
  const [naming, setNaming] = useState<{ id: string; v: string } | null>(null);
  const [nameErr, setNameErr] = useState(false);
  const shapeName = (s: Shape) => s.name ?? (s.text ? `${t(stLabel(s.kind))}: ${s.text.split('\n')[0]!.slice(0, 30)}` : t(stLabel(s.kind)));
  const row = (key: string, icon: ReactNode, name: string, hidden: boolean | null, onToggle: (() => void) | null, onRemove: () => void, sh?: Shape) => (
    <li key={key} className="tm-tree__row">
      <span className="tm-tree__icon">{icon}</span>
      {sh && naming?.id === sh.id ? (
        <form className="tm-tree__name" onSubmit={(e) => { e.preventDefault(); const n = cleanName(naming.v); if (!n) { setNameErr(true); return; } onShape(sh.id, { rename: n }); setNaming(null); setNameErr(false); }}>
          <input className="tm-ss__input" autoFocus maxLength={40} aria-label={t('tm.tree.rename', { name })} aria-invalid={nameErr} value={naming.v}
            onChange={(e) => setNaming({ id: sh.id, v: e.target.value.slice(0, 40) })} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNaming(null); setNameErr(false); } }} />
          {nameErr ? <small role="alert">{t('tm.tree.nameBad')}</small> : null}
        </form>
      ) : sh ? (
        <button type="button" className={`tm-tree__name tm-tree__pick${hidden ? ' is-off' : ''}`} title={t('tm.tree.select', { name })} onClick={() => onShape(sh.id, 'select')}
          onDoubleClick={() => setNaming({ id: sh.id, v: sh.name ?? '' })}>{name}</button>
      ) : <span className={`tm-tree__name${hidden ? ' is-off' : ''}`}>{name}</span>}
      {sh ? <button type="button" className="tm-ib" aria-label={t('tm.tree.rename', { name })} title={t('tm.tree.rename', { name })} onClick={() => setNaming({ id: sh.id, v: sh.name ?? '' })}><Icon d={PENCIL} size={18} /></button> : null}
      {sh ? <button type="button" className="tm-ib" aria-pressed={Boolean(sh.locked)} aria-label={t(sh.locked ? 'tm.tree.unlock' : 'tm.tree.lock', { name })} title={t(sh.locked ? 'tm.tree.unlock' : 'tm.tree.lock', { name })} onClick={() => onShape(sh.id, 'lock')}><Icon d={sh.locked ? LOCK : UNLOCK} size={18} /></button> : null}
      {onToggle ? <button type="button" className="tm-ib" aria-label={t(hidden ? 'tm.sd.show' : 'tm.sd.hide', { name })} title={t(hidden ? 'tm.sd.show' : 'tm.sd.hide', { name })} onClick={onToggle}><Icon d={hidden ? EYE_OFF : EYE} size={18} /></button> : null}
      <button type="button" className="tm-ib" aria-label={t('tm.sd.remove', { name })} title={t('tm.sd.remove', { name })} onClick={onRemove}><Icon d={I.trash} size={18} /></button>
    </li>
  );
  const empty = !shapes.length && !studies.length && !scripts.length;
  return (
    <Modal title={t('tm.cm.tree')} onClose={onClose} className="tm-tree">
      {empty ? <p className="tm-ind__empty">{t('tm.tree.empty')}</p> : (
        <div className="tm-tree__body">
          {studies.length || scripts.length ? <><h3 className="tm-tree__h">{t('tm.sd.title')}</h3>
            <ul className="tm-tree__list">
              {studies.map((s) => row(s.id, <Icon d={I.fx} size={18} />, studyTitle(s), Boolean(s.hidden), () => onStudy(s.id, 'hide'), () => onStudy(s.id, 'remove')))}
              {scripts.map((s) => row(s.id, <Icon d={I.code} size={18} />, s.name, null, null, () => onScript(s.id)))}
            </ul></> : null}
          {shapes.length ? <><h3 className="tm-tree__h">{t('tm.tree.drawings')}</h3>
            <ul className="tm-tree__list">
              {[...shapes].reverse().map((s) => row(s.id, <Icon d={TOOL_ICON[s.kind]} size={18} stroke={1.4} />, shapeName(s), Boolean(s.hidden), () => onShape(s.id, 'toggle'), () => onShape(s.id, 'remove'), s))}
            </ul></> : null}
        </div>
      )}
    </Modal>
  );
}
