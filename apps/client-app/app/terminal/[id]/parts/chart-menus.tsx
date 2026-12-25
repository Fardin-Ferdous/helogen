'use client';
// Chart menus (owner's screenshots 2026-12-13):
//  • ••• after the chart title: Copy price, Paste (Ctrl + V), Table view, Visual order, Pin to scale, Hide, Settings…
//  • the gear in the corner of the time axis: Auto, Lock price to bar ratio, Scale price chart only, Invert scale,
//    Regular / Percent / Indexed to 100 / Logarithmic, Move scale to left, Labels, Lines, Plus button, More settings…
// Sub-menus open in place (a click on the row), so they also work by keyboard and on touch screens.
import { useState } from 'react';
import { useUI, type MessageKey } from '@helogen/ui';
import type { ScaleOptions } from '@/app/_chart/price-chart';
import { Icon, I } from './icons';
import { Pop } from './pop';

function Check({ on }: { on: boolean }) {
  return <span className="tm-check" aria-hidden="true">{on ? <Icon d={I.check} size={14} stroke={2.2} /> : null}</span>;
}
function Sub({ label, value, children }: { label: string; value?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" role="menuitem" aria-expanded={open} className="tm-menu__item tm-menu__next" onClick={() => setOpen(!open)}>
        <span className="tm-check" aria-hidden="true" />{label}{value ? <span className="tm-muted tm-menu__val">{value}</span> : null}<Icon d={open ? I.chevDown : I.chevRight} size={16} />
      </button>
      {open ? <div className="tm-menu__sub">{children}</div> : null}
    </>
  );
}

export function LegendMenu({ price, onCopy, onPaste, onTable, onTop, top, left, onPin, onHide, onSettings }: {
  price: string | null; onCopy: () => void; onPaste: () => void; onTable: () => void; top: boolean; onTop: (v: boolean) => void;
  left: boolean; onPin: (left: boolean) => void; onHide: () => void; onSettings: () => void;
}) {
  const { t } = useUI();
  return (
    <Pop label={t('tm.leg.more')} btnClass="ht-legend__more" className="tm-pop--leg" trigger={<span aria-hidden="true">•••</span>}>
      {(close) => (
        <>
          <button type="button" role="menuitem" className="tm-menu__item" disabled={!price} onClick={() => { onCopy(); close(); }}><span className="tm-check" aria-hidden="true" />{t('tm.leg.copy', { price: price ?? '—' })}</button>
          <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onPaste(); close(); }}><span className="tm-check" aria-hidden="true" />{t('tm.leg.paste')}<span className="tm-menu__key">Ctrl + V</span></button>
          <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onTable(); close(); }}><span className="tm-check" aria-hidden="true" />{t('tm.leg.table')}</button>
          <hr className="tm-menu__sep" />
          <Sub label={t('tm.leg.order')}>
            <button type="button" role="menuitemradio" aria-checked={top} className="tm-menu__item" onClick={() => { onTop(true); close(); }}><Check on={top} />{t('tm.leg.front')}</button>
            <button type="button" role="menuitemradio" aria-checked={!top} className="tm-menu__item" onClick={() => { onTop(false); close(); }}><Check on={!top} />{t('tm.leg.back')}</button>
          </Sub>
          <Sub label={t('tm.leg.pin', { side: t(left ? 'tm.show.left' : 'tm.show.right').toLowerCase() })}>
            <button type="button" role="menuitemradio" aria-checked={!left} className="tm-menu__item" onClick={() => { onPin(false); close(); }}><Check on={!left} />{t('tm.leg.pinRight')}</button>
            <button type="button" role="menuitemradio" aria-checked={left} className="tm-menu__item" onClick={() => { onPin(true); close(); }}><Check on={left} />{t('tm.leg.pinLeft')}</button>
          </Sub>
          <hr className="tm-menu__sep" />
          <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onHide(); close(); }}><span className="tm-check" aria-hidden="true" />{t('tm.leg.hide')}</button>
          <hr className="tm-menu__sep" />
          <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onSettings(); close(); }}><Icon d={I.gear} size={16} />{t('tm.leg.settings')}</button>
        </>
      )}
    </Pop>
  );
}

const MODES: readonly { id: ScaleOptions['mode']; key: MessageKey; hot?: string }[] = [
  { id: 'regular', key: 'tm.scale.regular' }, { id: 'percent', key: 'tm.scale.percent', hot: 'Alt + P' },
  { id: 'indexed', key: 'tm.scale.indexed' }, { id: 'log', key: 'tm.scale.log', hot: 'Alt + L' },
];

export function ScaleMenu({ value, onChange, ratio, onMore, open, onOpen }: {
  value: ScaleOptions; onChange: (v: ScaleOptions) => void; ratio: string; onMore: () => void; open: boolean; onOpen: (v: boolean) => void;
}) {
  const { t } = useUI();
  const set = (p: Partial<ScaleOptions>) => onChange({ ...value, ...p });
  const row = (on: boolean, label: string, act: () => void, extra?: React.ReactNode) => (
    <button type="button" role="menuitemcheckbox" aria-checked={on} className="tm-menu__item" onClick={act}><Check on={on} />{label}{extra}</button>
  );
  return (
    <Pop label={t('tm.scale.label')} align="end" btnClass="ht-gear" className="tm-pop--scale" open={open} onOpenChange={onOpen} title={t('tm.scale.label')} trigger={<Icon d={I.gear} size={18} />}>
      {(close) => (
        <>
          {row(value.auto, t('tm.scale.auto'), () => set({ auto: !value.auto, lockRatio: false }), <span className="tm-muted tm-menu__val">{t('tm.scale.autoNote')}</span>)}
          {row(value.lockRatio, t('tm.scale.lock'), () => set({ lockRatio: !value.lockRatio, auto: value.lockRatio }), <span className="tm-muted tm-menu__val tm-num">{ratio}</span>)}
          {row(value.priceOnly, t('tm.scale.priceOnly'), () => set({ priceOnly: !value.priceOnly }))}
          {row(value.invert, t('tm.scale.invert'), () => set({ invert: !value.invert }), <span className="tm-menu__key">Alt + I</span>)}
          <hr className="tm-menu__sep" />
          {MODES.map((m) => (
            <button key={m.id} type="button" role="menuitemradio" aria-checked={value.mode === m.id} className="tm-menu__item" onClick={() => set({ mode: m.id })}>
              <Check on={value.mode === m.id} />{t(m.key)}{m.hot ? <span className="tm-menu__key">{m.hot}</span> : null}
            </button>
          ))}
          <hr className="tm-menu__sep" />
          {row(false, t(value.left ? 'tm.scale.toRight' : 'tm.scale.toLeft'), () => { set({ left: !value.left }); close(); })}
          <hr className="tm-menu__sep" />
          <Sub label={t('tm.scale.labels')}>
            {row(value.lastLabel, t('tm.scale.lastLabel'), () => set({ lastLabel: !value.lastLabel }))}
            {row(value.countdown, t('tm.scale.countdown'), () => set({ countdown: !value.countdown }))}
          </Sub>
          <Sub label={t('tm.scale.lines')}>
            {row(value.lastLine, t('tm.scale.lastLine'), () => set({ lastLine: !value.lastLine }))}
          </Sub>
          {row(value.plus, t('tm.scale.plus'), () => set({ plus: !value.plus }))}
          <hr className="tm-menu__sep" />
          <button type="button" role="menuitem" className="tm-menu__item" onClick={() => { onMore(); close(); }}><Icon d={I.gear} size={16} />{t('tm.scale.more')}</button>
        </>
      )}
    </Pop>
  );
}
