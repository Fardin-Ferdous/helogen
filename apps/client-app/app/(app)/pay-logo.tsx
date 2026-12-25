// Payment method logos for the Deposit and Withdrawal cards (owner, 2026-12-13): the real logos, served from
// /brand/pay (sources and licences in public/brand/pay/SOURCES.md). Crypto methods keep the coin-on-network icon.
import { CoinOnNetwork } from '@helogen/ui';
import type { Brand, CatalogEntry } from '@/lib/deposit-catalog';

const FILE: Record<Brand, { src: string; tile: boolean }> = {
  nagad: { src: '/brand/pay/nagad.png', tile: true },
  bkash: { src: '/brand/pay/bkash.png', tile: true },
  binancepay: { src: '/brand/pay/binancepay.png', tile: false },
  neteller: { src: '/brand/pay/neteller.svg', tile: false },
  skrill: { src: '/brand/pay/skrill.svg', tile: false },
};

export function PayLogo({ logo }: { logo: CatalogEntry['logo'] }) {
  // Owner's own logo for BNB itself (2026-12-13); tokens on BNB Chain keep the coin with the network badge.
  if ('coin' in logo && logo.coin === 'BNB') return <span className="dep-card__logo dep-logo" aria-hidden="true"><img src="/brand/pay/bnb.png" alt="" width={40} height={40} loading="lazy" decoding="async" /></span>;
  if ('coin' in logo) return <span className="dep-card__logo"><CoinOnNetwork coin={logo.coin} network={logo.network} size={40} /></span>;
  const f = FILE[logo.brand];
  return (
    <span className={`dep-card__logo dep-logo${f.tile ? ' dep-logo--tile' : ''}`} aria-hidden="true">
      <img src={f.src} alt="" width={40} height={40} loading="lazy" decoding="async" />
    </span>
  );
}
