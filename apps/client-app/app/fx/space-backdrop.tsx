'use client';
// The signed-in area's background: nebula glow, the star sky and a large turning Earth of gold dots, low on the right.
// It lives in the shared (app) layout, so with client-side page changes it is created once and keeps turning while
// pages change in front of it. In front of the Earth drift the 3D coins (flag fx.coin_drift, their own canvas). The planet pauses when the tab is
// hidden and draws one still frame with reduced motion or on a weak device (see home/globe.tsx). Decorative only.
// still (flag dashboard.still_sky, owner 2026-12-13): no flying coins, a still yellowish star sky and a still Earth.
import { Sky } from './sky';
import { Globe } from '../home/globe';
import { CoinDrift } from './coin-drift';

// earth (flag dashboard.earth): the Earth of gold dots. Off by owner request 2026-12-13: the still star sky stays.
// stars (flag dashboard.stars): the star sky. Off by owner request 2026-12-13: only the plain dark ground stays.
// pro (flag dashboard.pro_look, owner 2026-12-13): one calm black-and-gold look for the whole trader dashboard;
// the styles live in trader.css under .space-bg--pro.
// glow (flag dashboard.soft_glow, owner 2026-12-13): soft yellow light pooling at the edges of the black ground,
// with a fine smooth grain over it, like the owner's sample. Still, decorative only.
export function SpaceBackdrop({ coins = false, still = false, earth = true, stars = true, glow = false, pro = false }: { coins?: boolean; still?: boolean; earth?: boolean; stars?: boolean; glow?: boolean; pro?: boolean }) {
  return (
    <>
      <div className={pro ? 'space-bg space-bg--pro' : glow ? 'space-bg space-bg--soft' : 'space-bg'} aria-hidden="true" />
      {stars ? <Sky density={0.7} still={still} /> : null}
      {earth ? <div className="space-earth" aria-hidden="true">
        <div className="space-earth__halo" />
        <div className="space-earth__body" />
        <Globe className="space-earth__dots" rows={96} dot={260} fixed={still} />
        <div className="space-earth__rim" />
      </div> : null}
      {coins && !still ? <CoinDrift /> : null}
    </>
  );
}
