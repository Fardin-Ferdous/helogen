// Small pieces shared by the support pages (server components).
import { t, StatusPill, type Locale } from '@helogen/ui';
import type { Ticket } from '@helogen/support';

export function TicketStatus({ status, locale }: { status: Ticket['status']; locale: Locale }) {
  const tone = status === 'waiting_customer' ? 'pending' : status === 'closed' ? 'neutral' : 'info';
  return <StatusPill tone={tone}>{t(locale, `sup.st.${status}`)}</StatusPill>;
}
