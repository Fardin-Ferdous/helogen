'use client';
// Global left sidebar (reference layout): instruments, economic calendar, price alerts, the { } script editor and settings.
// Each button opens or closes its panel next to the chart.
import { useUI, type MessageKey } from '@helogen/ui';
import { Icon, I } from './icons';

/** 'info' (market details and trading hours) has no button: the Trading hours link opens it. */
export type SidePanel = 'instruments' | 'calendar' | 'alerts' | 'code' | 'info' | 'settings';
const ITEMS: readonly { id: Exclude<SidePanel, 'info'>; icon: keyof typeof I; label: MessageKey }[] = [
  { id: 'instruments', icon: 'menu', label: 'tm.side.instruments' },
  { id: 'calendar', icon: 'calendar', label: 'tm.side.calendar' },
  { id: 'alerts', icon: 'alarm', label: 'tm.side.alerts' },
  { id: 'code', icon: 'code', label: 'tm.side.code' },
  { id: 'settings', icon: 'gear', label: 'tm.side.settings' },
];

export function GlobalSidebar({ open, onToggle, hidden, alertCount }: { open: SidePanel | null; onToggle: (p: SidePanel) => void; hidden: ReadonlySet<SidePanel>; alertCount: number }) {
  const { t } = useUI();
  return (
    <aside className="tm-side" aria-label={t('tm.side.label')}>
      {ITEMS.filter((x) => !hidden.has(x.id)).map((x) => (
        <button key={x.id} type="button" className={`tm-side__btn${open === x.id ? ' is-on' : ''}`} aria-pressed={open === x.id} aria-label={t(x.label)} title={t(x.label)} onClick={() => onToggle(x.id)}>
          <Icon d={I[x.icon]} size={22} />
          {x.id === 'alerts' && alertCount ? <span className="tm-side__count">{alertCount}</span> : null}
        </button>
      ))}
    </aside>
  );
}
