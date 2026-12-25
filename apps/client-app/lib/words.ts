// Turns the identity service's English messages into the reader's language.
import { MESSAGES, PASSWORD_MESSAGES, GOOGLE_MESSAGES } from '@helogen/identity';
import { ACCOUNT_MESSAGES } from '@helogen/accounts';
import { MONEY_MESSAGES, ONCHAIN_MESSAGES, PAYOUT_MESSAGES } from '@helogen/money';
import { KYC_MESSAGES } from '@helogen/kyc';
import { TRADE_MESSAGES } from '@helogen/trading';
import { t, type Locale, type MessageKey } from '@helogen/ui';

const MAP = new Map<string, MessageKey>([
  ...Object.entries(MESSAGES).map(([k, v]) => [v, `msg.${k}` as MessageKey] as const),
  ...Object.entries(PASSWORD_MESSAGES).map(([k, v]) => [v, `pw.${k}` as MessageKey] as const),
  ...Object.entries(ACCOUNT_MESSAGES).map(([k, v]) => [v, `acc.err.${k}` as MessageKey] as const),
  ...Object.entries(MONEY_MESSAGES).map(([k, v]) => [v, `err.money.${k}` as MessageKey] as const),
  ...Object.entries(KYC_MESSAGES).map(([k, v]) => [v, `err.kyc.${k}` as MessageKey] as const),
  ...Object.entries(ONCHAIN_MESSAGES).map(([k, v]) => [v, `err.onchain.${k}` as MessageKey] as const),
  ...Object.entries(PAYOUT_MESSAGES).map(([k, v]) => [v, `err.payout.${k}` as MessageKey] as const),
  ...Object.entries(TRADE_MESSAGES).map(([k, v]) => [v, `err.trade.${k}` as MessageKey] as const),
  [GOOGLE_MESSAGES.linkNeeded, 'auth.google.link'],
  [GOOGLE_MESSAGES.taken, 'sec.google.taken'],
  [GOOGLE_MESSAGES.failed, 'auth.google.failed'],
  ['That passkey did not work. Try again.', 'msg.passkeyFailed'],
  ['Email confirmed. You can sign in now.', 'msg.emailConfirmed'],
  ['Password changed. Please sign in.', 'msg.passwordChanged'],
]);

export function say(locale: Locale, english: string | undefined): string | undefined {
  if (!english) return undefined;
  const key = MAP.get(english);
  return key ? t(locale, key) : english;
}
