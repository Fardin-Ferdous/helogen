'use client';
// The selected drawing (owner's brief 2026-12-14, reference screenshots): a floating toolbar above it (drag grip,
// line colour, text colour, line width, line style, settings, alert at its price, lock, remove, more), the right-click
// menu of a drawing, and its settings dialog (Style / Text / Coordinates / Visibility, Cancel / Ok).
// Every change here goes back as a whole new shape; the caller keeps undo history and storage.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import { SHAPE_COLORS, SHAPE_WIDTHS, SHAPE_DASHES, SHAPE_FONT_SIZES, toolDef, cleanShapeText, isShape, positionSize, POSITION_DEFAULTS, ACCT_MAX, EXTENDABLE, HAS_STATS, LEVEL_COLOURS, LEVELS_MAX, OPACITIES, cleanLevels, cleanName, levelsOf, type Shape, type Dash } from '@/lib/terminal/shapes';
import { styleOf, applyStyle, saveTemplate, removeTemplate, setDefault, type TemplateStore } from '@/lib/terminal/drawing-templates';
import { Icon, I } from './icons';
import { TOOL_ICON } from './tool-icons';
import { CHART_ICONS, CHART_ICON_NAMES } from '@/lib/terminal/chart-icons';
import { LOCK, UNLOCK, EYE_OFF, stLabel } from './chart-drawing-toolbar';
import { Pop } from './pop';
import { Modal } from './modal';

const dashIcon = (d: Dash) => <path d="M3 12h18" strokeDasharray={d === 'solid' ? undefined : d === 'dashed' ? '5 3' : '1 3'} />;
const SETTINGS = <><path d="M12 2l8.5 5v10L12 22l-8.5-5V7z" /><circle cx="12" cy="12" r="3" /></>;
const DRAG = <>{[8, 16].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.2" fill="currentColor" stroke="none" />))}</>;
const LABELLED = new Set<string>(['info', 'angle', 'hline', 'hray', 'long', 'short', 'pricerange', 'daterange', 'dprange']);
const hasText = (s: Shape) => Boolean(toolDef(s.kind).text);
const isPos = (s: Shape) => s.kind === 'long' || s.kind === 'short';
/** Paint bucket (area colour), as in the reference bar. */
const BUCKET = <><path d="M5 11l6-6 7 7-6 6a1.5 1.5 0 01-2 0l-5-5a1.5 1.5 0 010-2z" /><path d="M8.5 7.5L6 5" /><path d="M19.5 15s1.5 2 1.5 3a1.5 1.5 0 01-3 0c0-1 1.5-3 1.5-3z" /></>;

/** Position text (floating bar "T"): an own note shown on the box, the label colour and the label size. */
function PosText({ shape, onSet }: { shape: Shape; onSet: (p: Partial<Shape>) => void }) {
  const { t } = useUI();
  const [note, setNote] = useState(shape.text ?? '');
  const save = (v: string) => { const c = cleanShapeText(v.replace(/\n/g, ' ').slice(0, 80)); if (c !== null) onSet(c ? { text: c } : { text: undefined }); };
  return (
    <div className="tm-pos-text">
      <label className="tm-ss__label" htmlFor="tm-pos-note">{t('tm.sb.posNote')}</label>
      <input id="tm-pos-note" className="tm-ss__input" maxLength={80} value={note} placeholder={t('tm.sb.posNoteHint')}
        onChange={(e) => setNote(e.target.value)} onBlur={() => save(note)} onKeyDown={(e) => { if (e.key === 'Enter') save(note); }} />
      <span className="tm-ss__label">{t('tm.sb.textColor')}</span>
      <Swatches value={shape.textColor ?? '#B2B5BE'} onPick={(c) => onSet({ textColor: c })} />
      <span className="tm-ss__label">{t('tm.sb.posSize')}</span>
      <div className="tm-pos-text__sizes" role="radiogroup" aria-label={t('tm.sb.posSize')}>
        {SHAPE_FONT_SIZES.filter((n) => n <= 20).map((n) => (
          <button key={n} type="button" role="radio" aria-checked={(shape.size ?? 12) === n} className={`tm-menu__item${(shape.size ?? 12) === n ? ' is-on' : ''}`} onClick={() => onSet({ size: n })}>{n}</button>
        ))}
      </div>
    </div>
  );
}
const noLine = (s: Shape) => s.kind === 'emoji' || s.kind === 'arrowup' || s.kind === 'arrowdown' || s.kind === 'flag' || s.kind === 'long' || s.kind === 'short';

export function Swatches({ value, onPick, colors = SHAPE_COLORS }: { value: string; onPick: (c: string) => void; colors?: readonly string[] }) {
  return (
    <div className="tm-swatches" role="radiogroup">
      {colors.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={c} className={`tm-swatch${value === c ? ' is-on' : ''}`} style={{ background: c }} onClick={() => onPick(c)} />
      ))}
    </div>
  );
}

/** Floating toolbar of the selected drawing. It can be dragged along the chart by its grip. */
export function ShapeBar({ shape, locked, onChange, onDelete, onSettings, onAlert, onClone, onHide, onOrder }: {
  shape: Shape; locked: boolean; onChange: (s: Shape) => void; onDelete: () => void; onSettings: () => void;
  onAlert: (() => void) | null; onClone: () => void; onHide: () => void; onOrder: (front: boolean) => void;
}) {
  const { t } = useUI();
  const [shift, setShift] = useState({ x: 0, y: 0 });
  const grip = useRef<{ x: number; y: number; sx: number; sy: number } | null>(null);
  useEffect(() => { setShift({ x: 0, y: 0 }); }, [shape.id]);
  const set = (patch: Partial<Shape>) => { const next = { ...shape, ...patch }; if (!locked && isShape(next)) onChange(next); };
  const ib = (label: MessageKey, icon: ReactNode, onClick: () => void, on = false, disabled = false) => (
    <button type="button" className={`tm-sb__btn${on ? ' is-on' : ''}`} aria-label={t(label)} title={t(label)} aria-pressed={on || undefined} disabled={disabled} onClick={onClick}><Icon d={icon} size={18} stroke={1.5} /></button>
  );
  return (
    <div className="tm-sb" role="toolbar" aria-label={t('tm.sb.label')} style={{ transform: `translate(${shift.x}px, ${shift.y}px)` }}
      onPointerDown={(e) => e.stopPropagation()}>
      <span className="tm-sb__grip" aria-label={t('tm.sb.drag')} title={t('tm.sb.drag')}
        onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); grip.current = { x: e.clientX, y: e.clientY, sx: shift.x, sy: shift.y }; }}
        onPointerMove={(e) => { const g = grip.current; if (g) setShift({ x: g.sx + e.clientX - g.x, y: g.sy + e.clientY - g.y }); }}
        onPointerUp={() => { grip.current = null; }}><Icon d={DRAG} size={18} /></span>
      {!noLine(shape) ? (
        <Pop label={t('tm.sb.color')} btnClass="tm-sb__btn" title={t('tm.sb.color')} trigger={<span className="tm-sb__pen"><Icon d={I.edit} size={16} stroke={1.5} /><i style={{ background: shape.color }} /></span>}>
          {(close) => <Swatches value={shape.color} onPick={(c) => { set({ color: c }); close(); }} />}
        </Pop>
      ) : shape.kind !== 'emoji' && shape.kind !== 'long' && shape.kind !== 'short' ? (
        <Pop label={t('tm.sb.color')} btnClass="tm-sb__btn" title={t('tm.sb.color')} trigger={<span className="tm-sb__dot" style={{ background: shape.color }} />}>
          {(close) => <Swatches value={shape.color} onPick={(c) => { set({ color: c }); close(); }} />}
        </Pop>
      ) : null}
      {isPos(shape) ? (<>
        <Pop label={t('tm.sb.posText')} btnClass="tm-sb__btn" title={t('tm.sb.posText')} trigger={<span className="tm-sb__pen"><b>T</b><i style={{ background: shape.textColor ?? '#B2B5BE' }} /></span>}>
          {() => <PosText shape={shape} onSet={set} />}
        </Pop>
        <Pop label={t('tm.sb.tpColor')} btnClass="tm-sb__btn" title={t('tm.sb.tpColor')} trigger={<span className="tm-sb__pen"><Icon d={BUCKET} size={16} stroke={1.5} /><i style={{ background: shape.tpc ?? '#089981' }} /></span>}>
          {(close) => <Swatches value={shape.tpc ?? '#089981'} onPick={(c) => { set({ tpc: c }); close(); }} />}
        </Pop>
        <Pop label={t('tm.sb.slColor')} btnClass="tm-sb__btn" title={t('tm.sb.slColor')} trigger={<span className="tm-sb__pen"><Icon d={BUCKET} size={16} stroke={1.5} /><i style={{ background: shape.slc ?? '#F23645' }} /></span>}>
          {(close) => <Swatches value={shape.slc ?? '#F23645'} onPick={(c) => { set({ slc: c }); close(); }} />}
        </Pop>
      </>) : null}
      {hasText(shape) ? (
        <Pop label={t('tm.sb.textColor')} btnClass="tm-sb__btn" title={t('tm.sb.textColor')} trigger={<span className="tm-sb__pen"><b>T</b><i style={{ background: shape.textColor ?? shape.color }} /></span>}>
          {(close) => <Swatches value={shape.textColor ?? shape.color} onPick={(c) => { set({ textColor: c }); close(); }} />}
        </Pop>
      ) : null}
      {!noLine(shape) ? (
        <>
          <Pop label={t('tm.sb.width')} btnClass="tm-sb__btn tm-sb__btn--wide" title={t('tm.sb.width')} trigger={<span className="tm-sb__w"><i style={{ blockSize: shape.width }} />{shape.width}px</span>}>
            {(close) => (
              <div role="menu">
                {SHAPE_WIDTHS.map((w) => (
                  <button key={w} type="button" role="menuitemradio" aria-checked={shape.width === w} className={`tm-menu__item${shape.width === w ? ' is-on' : ''}`} onClick={() => { set({ width: w }); close(); }}>
                    <span className="tm-sb__w"><i style={{ blockSize: w }} />{w}px</span>
                  </button>
                ))}
              </div>
            )}
          </Pop>
          <Pop label={t('tm.sb.style')} btnClass="tm-sb__btn" title={t('tm.sb.style')} trigger={<Icon d={dashIcon(shape.dash)} size={18} stroke={2} />}>
            {(close) => (
              <div role="menu">
                {SHAPE_DASHES.map((d) => (
                  <button key={d} type="button" role="menuitemradio" aria-checked={shape.dash === d} className={`tm-menu__item${shape.dash === d ? ' is-on' : ''}`} onClick={() => { set({ dash: d }); close(); }}>
                    <Icon d={dashIcon(d)} size={20} stroke={2} />{t(`tm.sb.dash.${d}` as MessageKey)}
                  </button>
                ))}
              </div>
            )}
          </Pop>
        </>
      ) : null}
      {ib('tm.sb.settings', SETTINGS, onSettings)}
      {onAlert ? ib('tm.sb.alert', I.alarmAdd, onAlert) : null}
      {ib(shape.locked ? 'tm.sb.unlock' : 'tm.sb.lock', shape.locked ? LOCK : UNLOCK, () => onChange({ ...shape, locked: !shape.locked }), Boolean(shape.locked))}
      {ib('tm.sb.delete', I.trash, onDelete, false, locked)}
      <Pop label={t('tm.sb.more')} btnClass="tm-sb__btn" title={t('tm.sb.more')} trigger={<Icon d={I.dots} size={18} />} align="end">
        {(close) => (
          <div role="menu">
            <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onClone(); close(); }}><Icon d={I.square} size={18} />{t('tm.sb.clone')}</button>
            <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onOrder(true); close(); }}><Icon d={I.up} size={18} />{t('tm.sb.front')}</button>
            <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onOrder(false); close(); }}><Icon d={I.down} size={18} />{t('tm.sb.back')}</button>
            <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onHide(); close(); }}><Icon d={EYE_OFF} size={18} />{t('tm.sb.hide')}</button>
          </div>
        )}
      </Pop>
    </div>
  );
}

/** Right-click menu of a drawing, at the pointer. */
export function ShapeMenu({ x, y, shape, locked, onClose, onSettings, onClone, onLock, onHide, onOrder, onDelete, onAlert }: {
  x: number; y: number; shape: Shape; locked: boolean; onClose: () => void; onSettings: () => void; onClone: () => void; onLock: () => void;
  onHide: () => void; onOrder: (front: boolean) => void; onDelete: () => void; onAlert: (() => void) | null;
}) {
  const { t } = useUI();
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  useEffect(() => {
    const el = box.current;
    if (el) {
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      setAt({ left: Math.max(4, Math.min(x, vw - el.offsetWidth - 4)), top: Math.max(4, Math.min(y, vh - el.offsetHeight - 4)) });
      el.querySelector<HTMLElement>('button')?.focus();
    }
    const down = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [x, y, onClose]);
  const item = (label: MessageKey, icon: ReactNode, run: () => void, disabled = false) => (
    <button type="button" role="menuitem" className="tm-menu__item" disabled={disabled} onClick={() => { run(); onClose(); }}><Icon d={icon} size={18} />{t(label)}</button>
  );
  return (
    <div ref={box} className="tm-menu tm-ctx" role="menu" aria-label={t(stLabel(shape.kind))} style={{ position: 'fixed', left: at.left, top: at.top }}>
      <div className="tm-tfgroup__title">{t(stLabel(shape.kind))}</div>
      {item('tm.sb.settings', SETTINGS, onSettings)}
      {item('tm.sb.clone', I.square, onClone)}
      {onAlert ? item('tm.sb.alert', I.alarmAdd, onAlert) : null}
      <span className="tm-menu__sep" />
      {item('tm.sb.front', I.up, () => onOrder(true))}
      {item('tm.sb.back', I.down, () => onOrder(false))}
      {item(shape.locked ? 'tm.sb.unlock' : 'tm.sb.lock', shape.locked ? LOCK : UNLOCK, onLock)}
      {item('tm.sb.hide', EYE_OFF, onHide)}
      <span className="tm-menu__sep" />
      {item('tm.sb.delete', I.trash, onDelete, locked)}
    </div>
  );
}

/** Settings dialog of one drawing. Nothing changes on the chart until Ok; Ok checks every value again. */
export function ShapeSettings({ shape, digits, onSave, onClose, templates, onTemplates }: {
  shape: Shape; digits: number; onSave: (s: Shape) => void; onClose: () => void;
  /** Saved looks (this browser); left out where templates are not offered. */
  templates?: TemplateStore; onTemplates?: (t: TemplateStore) => void;
}) {
  const { t } = useUI();
  type Tab = 'inputs' | 'style' | 'levels' | 'text' | 'coords' | 'vis';
  const isPos = shape.kind === 'long' || shape.kind === 'short';
  const [tab, setTab] = useState<Tab>(isPos ? 'inputs' : 'style');
  const [acct, setAcct] = useState(String(shape.acct ?? POSITION_DEFAULTS.acct));
  const [risk, setRisk] = useState(String(shape.risk ?? POSITION_DEFAULTS.risk));
  const hasLevels = Boolean(toolDef(shape.kind).levels);
  // Levels: every level the tool knows plus the customer's own, each on or off; a colour each where the tool has one.
  const [lvRows, setLvRows] = useState(() => {
    const own = levelsOf(shape), all = [...new Set([...(toolDef(shape.kind).levels ?? []), ...own])].sort((x, y) => x - y);
    return all.map((v) => ({ v: String(v), on: own.includes(v), c: shape.lvc?.[own.indexOf(v)] ?? shape.color }));
  });
  const [tplName, setTplName] = useState('');
  const [d, setD] = useState<Shape>(shape);
  const [prices, setPrices] = useState(() => shape.pts.map((q) => q.p.toFixed(digits)));
  const [err, setErr] = useState<string | null>(null);
  const tabs: [Tab, MessageKey][] = [...(isPos ? [['inputs', 'tm.ss.inputs'] as [Tab, MessageKey]] : []), ['style', 'tm.ss.style'], ...(hasLevels ? [['levels', 'tm.ss.levels'] as [Tab, MessageKey]] : []), ...(hasText(shape) ? [['text', 'tm.ss.text'] as ['text', MessageKey]] : []),
    ...(shape.pts.length <= 6 && shape.kind !== 'anchored' ? [['coords', 'tm.ss.coords'] as ['coords', MessageKey]] : []), ['vis', 'tm.ss.visibility']];
  const def = toolDef(shape.kind);
  const save = () => {
    if (shape.locked) { setErr(t('tm.ss.locked')); return; }
    const pts = d.pts.map((q, i) => ({ t: q.t, p: prices[i] !== shape.pts[i]!.p.toFixed(digits) ? Number(prices[i]) : q.p }));
    if (pts.some((q) => !Number.isFinite(q.p) || q.p <= 0)) { setErr(t('tm.ss.bad')); return; }
    let next: Shape = { ...d, pts };
    if (hasLevels) {
      const on = lvRows.filter((r) => r.on && r.v.trim() !== '');
      const lv = cleanLevels(on.map((r) => Number(r.v)));
      if (!lv) { setErr(t('tm.ss.levelsBad')); return; }
      const same = JSON.stringify(lv) === JSON.stringify(toolDef(shape.kind).levels ?? []);
      const byV = new Map(on.map((r) => [Math.round(Number(r.v) * 10_000) / 10_000, r.c]));
      const lvc = LEVEL_COLOURS.has(shape.kind) ? lv.map((v) => byV.get(v) ?? d.color) : undefined;
      const plainCols = !lvc || lvc.every((c) => c === d.color);
      const { lv: _a, lvc: _b, ...rest } = next;
      void _a; void _b;
      next = { ...rest, ...(same ? {} : { lv }), ...(plainCols ? {} : { lvc }) };
    }
    if (isPos) {
      const a = Number(acct), r = Number(risk);
      if (!(Number.isFinite(a) && a > 0 && a <= ACCT_MAX)) { setErr(t('tm.ss.acctBad')); return; }
      if (!(Number.isFinite(r) && r > 0 && r <= 100)) { setErr(t('tm.ss.riskBad')); return; }
      next = { ...next, acct: a, risk: r };
    }
    if (hasText(shape)) {
      const text = cleanShapeText(d.text ?? '');
      if (text === null) { setErr(t('tm.ss.textBad')); return; }
      next = { ...next, text };
    }
    if (!isShape(next)) { setErr(t('tm.ss.bad')); return; }
    onSave(next);
  };
  return (
    <Modal title={t('tm.ss.title', { tool: t(stLabel(shape.kind)) })} onClose={onClose} className="tm-ss">
      <div className="tm-ss__tabs" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tm-ss__tab${tab === k ? ' is-on' : ''}`} onClick={() => setTab(k)}>{t(label)}</button>
        ))}
      </div>
      <div className="tm-ss__body" role="tabpanel">
        {tab === 'inputs' && isPos ? (() => {
          const a = Number(acct), r = Number(risk);
          const sz = Number.isFinite(a) && a > 0 && Number.isFinite(r) && r > 0 ? positionSize({ ...d, acct: a, risk: r }) : null;
          return (
            <div className="tm-ss__coords">
              <label className="tm-ss__row"><span>{t('tm.ss.acct')}</span>
                <input className="tm-ss__input" inputMode="decimal" value={acct} onChange={(e) => setAcct(e.target.value.replace(/[^0-9.]/g, '').slice(0, 16))} /></label>
              <label className="tm-ss__row"><span>{t('tm.ss.risk')}</span>
                <input className="tm-ss__input" inputMode="decimal" value={risk} onChange={(e) => setRisk(e.target.value.replace(/[^0-9.]/g, '').slice(0, 6))} /></label>
              <p className="tm-ss__row"><span>{t('tm.ss.qty')}</span><b>{sz ? (sz.qty >= 100 ? sz.qty.toFixed(0) : sz.qty.toPrecision(4)) : '—'}</b></p>
              <p className="tm-ss__note">{t('tm.ss.posNote')}</p>
            </div>
          );
        })() : null}
        {tab === 'style' ? (
          <>
            {!noLine(shape) || shape.kind === 'flag' || shape.kind === 'arrowup' || shape.kind === 'arrowdown' ? (
              <div className="tm-ss__row"><span>{t('tm.sb.color')}</span><Swatches value={d.color} onPick={(c) => setD({ ...d, color: c })} /></div>
            ) : null}
            {!noLine(shape) ? (
              <>
                <div className="tm-ss__row"><span>{t('tm.sb.width')}</span>
                  <div className="tm-ss__seg">{SHAPE_WIDTHS.map((w) => <button key={w} type="button" aria-pressed={d.width === w} className={`tm-ss__segb${d.width === w ? ' is-on' : ''}`} onClick={() => setD({ ...d, width: w })}>{w}px</button>)}</div>
                </div>
                <div className="tm-ss__row"><span>{t('tm.sb.style')}</span>
                  <div className="tm-ss__seg">{SHAPE_DASHES.map((x) => <button key={x} type="button" aria-pressed={d.dash === x} aria-label={t(`tm.sb.dash.${x}` as MessageKey)} title={t(`tm.sb.dash.${x}` as MessageKey)} className={`tm-ss__segb${d.dash === x ? ' is-on' : ''}`} onClick={() => setD({ ...d, dash: x })}><Icon d={dashIcon(x)} size={22} stroke={2} /></button>)}</div>
                </div>
              </>
            ) : null}
            {shape.kind === 'icon' ? (
              <div className="tm-ss__row"><span>{t('tm.ss.icon')}</span>
                <div className="tm-stickers">{CHART_ICON_NAMES.map((n) => (
                  <button key={n} type="button" aria-pressed={d.icon === n} aria-label={n} title={n} className={`tm-sticker${d.icon === n ? ' is-on' : ''}`} onClick={() => setD({ ...d, icon: n })}>
                    <Icon thin d={<path d={CHART_ICONS[n]} />} size={20} />
                  </button>))}
                </div>
              </div>
            ) : null}
            {!noLine(shape) ? (
              <div className="tm-ss__row"><span>{t('tm.ss.opacity')}</span>
                <div className="tm-ss__seg">{OPACITIES.map((o) => <button key={o} type="button" aria-pressed={(d.op ?? 1) === o} className={`tm-ss__segb${(d.op ?? 1) === o ? ' is-on' : ''}`} onClick={() => setD(o === 1 ? (({ op: _o, ...r }) => { void _o; return r; })(d) : { ...d, op: o })}>{Math.round(o * 100)}%</button>)}</div>
              </div>
            ) : null}
            {EXTENDABLE.has(shape.kind) ? <>
              <label className="tm-ss__check"><input type="checkbox" checked={Boolean(d.extL)} onChange={(e) => setD({ ...d, extL: e.target.checked })} />{t('tm.ss.extL')}</label>
              <label className="tm-ss__check"><input type="checkbox" checked={Boolean(d.extR)} onChange={(e) => setD({ ...d, extR: e.target.checked })} />{t('tm.ss.extR')}</label>
            </> : null}
            {HAS_STATS.has(shape.kind) ? <label className="tm-ss__check"><input type="checkbox" checked={Boolean(d.stats)} onChange={(e) => setD({ ...d, stats: e.target.checked })} />{t('tm.ss.stats')}</label> : null}
            {def.fill ? <label className="tm-ss__check"><input type="checkbox" checked={d.fill} onChange={(e) => setD({ ...d, fill: e.target.checked })} />{t('tm.ss.fill')}</label> : null}
            {def.levels || LABELLED.has(shape.kind) ? <label className="tm-ss__check"><input type="checkbox" checked={d.labels} onChange={(e) => setD({ ...d, labels: e.target.checked })} />{t('tm.ss.labels')}</label> : null}
          </>
        ) : null}
        {tab === 'levels' && hasLevels ? (
          <div className="tm-ss__coords">
            {lvRows.map((r, i) => (
              <div key={i} className="tm-ss__row">
                <label className="tm-ss__check"><input type="checkbox" checked={r.on} aria-label={t('tm.ss.levelOn', { n: r.v || '…' })} onChange={(e) => setLvRows(lvRows.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} /></label>
                <input className="tm-ss__input" inputMode="decimal" aria-label={t('tm.ss.level', { n: String(i + 1) })} value={r.v}
                  onChange={(e) => setLvRows(lvRows.map((x, j) => (j === i ? { ...x, v: e.target.value.replace(/[^0-9.-]/g, '').slice(0, 9) } : x)))} />
                {LEVEL_COLOURS.has(shape.kind) ? <Pop label={t('tm.sb.color')} btnClass="tm-ib" trigger={<span className="tm-swatch" style={{ background: r.c }} />}>
                  {(close) => <Swatches value={r.c} onPick={(c) => { setLvRows(lvRows.map((x, j) => (j === i ? { ...x, c } : x))); close(); }} />}
                </Pop> : null}
              </div>
            ))}
            <div className="tm-ss__row">
              <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" disabled={lvRows.length >= LEVELS_MAX} onClick={() => setLvRows([...lvRows, { v: '', on: true, c: d.color }])}>{t('tm.ss.levelAdd')}</button>
              <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={() => setLvRows((toolDef(shape.kind).levels ?? []).map((v) => ({ v: String(v), on: true, c: d.color })))}>{t('tm.ss.levelReset')}</button>
            </div>
          </div>
        ) : null}
        {tab === 'text' ? (
          <>
            {shape.kind === 'table' ? <p className="tm-ss__note">{t('tm.ss.tableHint')}</p> : null}
            <textarea className="tm-ss__text" rows={4} maxLength={200} value={d.text ?? ''} aria-label={t('tm.ss.text')} onChange={(e) => setD({ ...d, text: e.target.value.slice(0, 200) })} />
            <div className="tm-ss__row"><span>{t('tm.sb.textColor')}</span><Swatches value={d.textColor ?? d.color} onPick={(c) => setD({ ...d, textColor: c })} /></div>
            <div className="tm-ss__row"><span>{t('tm.ss.size')}</span>
              <div className="tm-ss__seg">{SHAPE_FONT_SIZES.map((z) => <button key={z} type="button" aria-pressed={(d.size ?? 14) === z} className={`tm-ss__segb${(d.size ?? 14) === z ? ' is-on' : ''}`} onClick={() => setD({ ...d, size: z })}>{z}</button>)}</div>
            </div>
          </>
        ) : null}
        {tab === 'coords' ? (
          <div className="tm-ss__coords">
            {d.pts.map((q, i) => (
              <label key={i} className="tm-ss__row">
                <span>{t('tm.ss.point', { n: String(i + 1) })} · {t('tm.ss.price')}</span>
                <input className="tm-ss__input" inputMode="decimal" value={prices[i] ?? ''} onChange={(e) => setPrices(prices.map((p, j) => (j === i ? e.target.value.replace(/[^0-9.]/g, '').slice(0, 20) : p)))} />
                {shape.kind !== 'hline' ? <small>{t('tm.ss.time')}: {new Date(q.t).toISOString().slice(0, 16).replace('T', ' ')} UTC</small> : null}
              </label>
            ))}
          </div>
        ) : null}
        {tab === 'vis' ? <label className="tm-ss__check"><input type="checkbox" checked={!d.hidden} onChange={(e) => setD({ ...d, hidden: !e.target.checked })} />{t('tm.ss.visible')}</label> : null}
        {err ? <p className="tm-ss__err" role="alert">{err}</p> : null}
      </div>
      <div className="tm-ss__foot">
        <span className="tm-ss__icon"><Icon d={TOOL_ICON[shape.kind]} size={20} stroke={1.4} /></span>
        {templates && onTemplates ? (
          <Pop label={t('tm.tpl.menu')} btnClass="tm-btn tm-btn--ghost tm-btn--sm" trigger={<span>{t('tm.tpl.menu')}</span>}>
            {(close) => (
              <div className="tm-menu" role="menu">
                {(templates.named[shape.kind] ?? []).map((x) => (
                  <div key={x.name} className="tm-tpl__row">
                    <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { setD(applyStyle(d, x.style)); close(); }}>{x.name}</button>
                    <button type="button" className="tm-ib" aria-label={t('tm.tpl.remove', { name: x.name })} title={t('tm.tpl.remove', { name: x.name })} onClick={() => onTemplates(removeTemplate(templates, shape.kind, x.name))}><Icon d={I.trash} size={16} /></button>
                  </div>
                ))}
                <form className="tm-tpl__save" onSubmit={(e) => {
                  e.preventDefault();
                  const n = cleanName(tplName);
                  const next = n ? saveTemplate(templates, shape.kind, n, styleOf(d)) : null;
                  if (!next) { setErr(t('tm.tpl.bad')); return; }
                  onTemplates(next); setTplName(''); close();
                }}>
                  <input className="tm-ss__input" maxLength={40} placeholder={t('tm.tpl.name')} aria-label={t('tm.tpl.name')} value={tplName} onChange={(e) => setTplName(e.target.value.slice(0, 40))} />
                  <button type="submit" className="tm-btn tm-btn--ghost tm-btn--sm" disabled={!tplName.trim()}>{t('tm.tpl.save')}</button>
                </form>
                <div className="tm-menu__sep" />
                <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onTemplates(setDefault(templates, shape.kind, styleOf(d))); close(); }}>{t('tm.tpl.asDefault')}</button>
                {templates.def[shape.kind] ? <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onTemplates(setDefault(templates, shape.kind, null)); setD(applyStyle(d, {})); close(); }}>{t('tm.tpl.reset')}</button> : null}
              </div>
            )}
          </Pop>
        ) : null}
        <button type="button" className="tm-btn tm-btn--ghost tm-btn--sm" onClick={onClose}>{t('tm.ss.cancel')}</button>
        <button type="button" className="tm-btn tm-btn--accent tm-btn--sm" onClick={save}>{t('tm.ss.ok')}</button>
      </div>
    </Modal>
  );
}
