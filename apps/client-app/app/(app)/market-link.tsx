// A market name that opens trading on that market (owner, 2026-12-13: "any currency anywhere in the dashboard opens
// trading"), used on Contract specifications, Order history and Analytics. The customer's terminal choice decides
// where it goes (lib/trade-link); anything that is not a plain symbol stays plain text.
import type { ReactNode } from 'react';
import { tradeLink, type TerminalChoice } from '../../lib/trade-link';

export function MarketLink({ symbol, choice, title, children }: { symbol: string; choice: TerminalChoice; title?: string; children?: ReactNode }) {
  const link = tradeLink(symbol, choice);
  if (!link) return <>{children ?? symbol}</>;
  return <a className="mkt-link" href={link.href} target="_blank" rel={link.external ? 'noopener noreferrer' : 'noopener'} title={title}>{children ?? symbol}</a>;
}
