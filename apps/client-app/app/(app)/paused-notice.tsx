// Tells the customer up front when an emergency switch has paused this kind of money movement,
// instead of only after they press the button. The server still refuses on its own (this is only a notice).
import { t, Banner, type Locale } from '@helogen/ui';
import { controls } from '@/lib/controls';

type Kind = 'pause_deposits' | 'pause_withdrawals' | 'pause_transfers';

export async function PausedNotice({ kind, locale }: { kind: Kind; locale: Locale }) {
  const c = controls();
  const paused = (await c.paused(kind)) || (await c.paused('read_only_mode'));
  return paused ? <Banner tone="pending" title={t(locale, 'err.money.paused')} /> : null;
}
