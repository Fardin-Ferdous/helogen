// Where a click on a market goes (owner, 2026-12-13: any currency anywhere in the dashboard opens trading). The
// customer's saved terminal choice decides: the desktop choice opens MetaTrader 5; otherwise the Helogen Terminal on
// that market. Only a plain symbol name gets into the address. Pure and tested.
export type TerminalChoice = 'ask' | 'web' | 'desktop';
export const MT5_OPEN = 'https://www.metatrader5.com/en/download';

export function tradeLink(symbol: string, choice: TerminalChoice): { href: string; external: boolean } | null {
  if (typeof symbol !== 'string' || !/^[A-Z0-9]{3,12}$/.test(symbol)) return null;
  if (choice === 'desktop') return { href: MT5_OPEN, external: true };
  return { href: `/terminal?symbol=${symbol}`, external: false };
}
