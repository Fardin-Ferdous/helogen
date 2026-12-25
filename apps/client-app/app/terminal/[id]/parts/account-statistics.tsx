'use client';
// Account statistics strip (reference layout): Equity, Free margin, Balance, Margin, Margin level and the
// connection indicator at the far right.
import { useUI, type MessageKey } from '@helogen/ui';

export function AccountStatistics({ equity, free, balance, margin, level, marginCall, conn }: {
  equity: string; free: string; balance: string; margin: string; level: string; marginCall: boolean; conn: 'live' | 'stale' | 'down' | 'offline';
}) {
  const { t } = useUI();
  const rows: [MessageKey, string][] = [['ht.equity', equity], ['ht.free', free], ['ht.balance', balance], ['ht.margin', margin], ['ht.level', level]];
  return (
    <footer className="tm-stats">
      <dl>
        {rows.map(([k, v]) => <div key={k}><dt>{t(k)}:</dt><dd className="tm-num">{v}</dd></div>)}
      </dl>
      {marginCall ? <span className="tm-warn" role="alert">{t('ht.marginCall')}</span> : null}
      <span className={`tm-conn tm-conn--${conn}`} role="status" title={t(`ht.conn.${conn}` as MessageKey)}>
        <span className="tm-signal" aria-hidden="true"><i /><i /><i /><i /></span>
        <span className="sr-only">{t(`ht.conn.${conn}` as MessageKey)}</span>
      </span>
    </footer>
  );
}
