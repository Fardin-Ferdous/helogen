'use client';
// Bar replay toolbar (owner's reference screenshots, 2026-12-14): Jump to… (select a bar on the chart, a date, the
// first available bar or a random bar), Play / Pause, Forward (one bar), To real-time, Close, and a grip to drag it.
// Every button has its name as a tooltip. Replay is display only: no order can be placed while it runs.
import { useRef, useState } from 'react';
import { useUI } from '@helogen/ui';
import { Icon, I } from './icons';
import { Pop } from './pop';
import { localInputToMs } from '@/lib/terminal/replay';

const DRAG = <>{[8, 16].flatMap((x) => [6, 12, 18].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.2" fill="currentColor" stroke="none" />))}</>;
/** Jump to: two candles and an arrow pointing back. */
export const JUMP = <><path d="M5 4v16M9 4v16" /><rect x="3.5" y="8" width="3" height="7" /><rect x="7.5" y="6" width="3" height="9" /><path d="M21 11.5h-7.5M16 9l-2.5 2.5L16 14" /></>;
const PLAY = <path d="M7 5l11 7-11 7z" />;
const PAUSE = <path d="M8 5v14M16 5v14" />;
const FORWARD = <><path d="M6 5v14" /><path d="M10 5l9 7-9 7z" /></>;
const REALTIME = <><path d="M6 5l9 7-9 7z" /><path d="M18 5v14" /></>;

export type JumpHow = 'select' | 'first' | 'random';

export function ReplayBar({ picking, playing, atEnd, live, busy, onJump, onDate, onPlay, onForward, onRealtime, onClose }: {
  picking: boolean; playing: boolean; atEnd: boolean; live: boolean; busy: boolean;
  onJump: (how: JumpHow) => void; onDate: (ms: number) => void; onPlay: () => void; onForward: () => void; onRealtime: () => void; onClose: () => void;
}) {
  const { t } = useUI();
  const [shift, setShift] = useState({ x: 0, y: 0 });
  const grip = useRef<{ x: number; y: number; sx: number; sy: number } | null>(null);
  const [date, setDate] = useState('');
  const [bad, setBad] = useState(false);
  const off = picking || live || busy;
  const ib = (label: string, icon: React.ReactNode, onClick: () => void, disabled = false, on = false) => (
    <button type="button" className={`tm-sb__btn tm-replay__btn${on ? ' is-on' : ''}`} aria-label={label} title={label} disabled={disabled} aria-pressed={on || undefined} onClick={onClick}><Icon thin d={icon} size={22} /></button>
  );
  return (
    <div className="tm-replay tm-replay--bar" role="toolbar" aria-label={t('tm.replay')} style={{ transform: `translate(calc(-50% + ${shift.x}px), ${shift.y}px)` }} onPointerDown={(e) => e.stopPropagation()}>
      <Pop label={t('tm.replay.jump')} title={t('tm.replay.jump')} btnClass={`tm-sb__btn tm-replay__btn${picking ? ' is-on' : ''}`} trigger={<Icon thin d={JUMP} size={22} />}>
        {(close) => (
          <div className="tm-menu tm-replay__menu" role="menu">
            <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onJump('select'); close(); }}>{t('tm.replay.selectBar')}</button>
            <form className="tm-replay__date" onSubmit={(e) => { e.preventDefault(); const ms = localInputToMs(date); if (ms === null) { setBad(true); return; } onDate(ms); close(); }}>
              <label className="tm-ss__label" htmlFor="tm-replay-date">{t('tm.replay.selectDate')}</label>
              <span className="tm-replay__daterow">
                <input id="tm-replay-date" type="datetime-local" className="tm-ss__input" value={date} aria-invalid={bad} onChange={(e) => { setDate(e.target.value); setBad(false); }} />
                <button type="submit" className="tm-btn tm-btn--ghost tm-btn--sm" disabled={!date}>{t('tm.replay.go')}</button>
              </span>
              {bad ? <small className="tm-ss__err" role="alert">{t('tm.replay.badDate')}</small> : null}
            </form>
            <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onJump('first'); close(); }}>{t('tm.replay.first')}</button>
            <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onJump('random'); close(); }}>{t('tm.replay.random')}</button>
          </div>
        )}
      </Pop>
      {ib(t(playing ? 'tm.replay.pause' : 'tm.replay.play'), playing ? PAUSE : PLAY, onPlay, off || atEnd)}
      {ib(t('tm.replay.forward'), FORWARD, onForward, off || atEnd)}
      {ib(t('tm.replay.realtime'), REALTIME, onRealtime, live && !picking)}
      {ib(t('tm.replay.exit'), I.close, onClose)}
      <span className="tm-replay__sep" />
      <span className="tm-sb__grip" aria-label={t('tm.sb.drag')} title={t('tm.sb.drag')}
        onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); grip.current = { x: e.clientX, y: e.clientY, sx: shift.x, sy: shift.y }; }}
        onPointerMove={(e) => { const g = grip.current; if (g) setShift({ x: g.sx + e.clientX - g.x, y: g.sy + e.clientY - g.y }); }}
        onPointerUp={() => { grip.current = null; }}><Icon d={DRAG} size={18} /></span>
      {picking ? <span className="tm-replay__hint" role="status">{t('tm.replay.pickHint')}</span> : busy ? <span className="tm-replay__hint" role="status">{t('tm.replay.loading')}</span> : null}
    </div>
  );
}
