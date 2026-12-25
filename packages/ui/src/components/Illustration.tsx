/**
 * 3D-style illustrations drawn as plain SVG (no images, no library): light from the top left, a darker side for
 * depth, a highlight and a soft shadow. Colours come from the theme (stop classes in ui.css use --brand and the
 * surface tokens), so they follow dark and light mode and each app's brand. Always decorative (aria-hidden).
 */
import type { ReactElement } from 'react';

export type IllustrationName = 'coins' | 'wallet' | 'shield' | 'chart' | 'idcard' | 'box' | 'alert' | 'cloud' | 'rocket';

const Defs = ({ p }: { p: string }) => (
  <defs>
    <linearGradient id={`${p}g`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" className="i3-hi" /><stop offset=".55" className="i3-mid" /><stop offset="1" className="i3-lo" /></linearGradient>
    <linearGradient id={`${p}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="i3-mid" /><stop offset="1" className="i3-deep" /></linearGradient>
    <linearGradient id={`${p}n`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" className="i3-n-hi" /><stop offset="1" className="i3-n-lo" /></linearGradient>
    <radialGradient id={`${p}sh`} cx=".5" cy=".5" r=".5"><stop offset="0" className="i3-shadow" /><stop offset="1" className="i3-shadow" stopOpacity="0" /></radialGradient>
  </defs>
);

const Shadow = ({ p, cx = 60, cy = 108, rx = 40 }: { p: string; cx?: number; cy?: number; rx?: number }) => <ellipse cx={cx} cy={cy} rx={rx} ry={rx * 0.16} fill={`url(#${p}sh)`} />;

/** One coin lying flat: side band, face and a rim highlight. */
function Coin({ p, cx, y, r = 26, t = 7 }: { p: string; cx: number; y: number; r?: number; t?: number }) {
  const ry = r * 0.36;
  return (
    <g>
      <path d={`M${cx - r} ${y} v${t} a${r} ${ry} 0 0 0 ${r * 2} 0 v-${t} z`} fill={`url(#${p}s)`} />
      <ellipse cx={cx} cy={y} rx={r} ry={ry} fill={`url(#${p}g)`} />
      <ellipse cx={cx} cy={y} rx={r * 0.7} ry={ry * 0.7} fill="none" className="i3-line" strokeWidth="1.6" />
      <path d={`M${cx - r * 0.62} ${y - ry * 0.5} a${r * 0.7} ${ry * 0.7} 0 0 1 ${r * 0.8} -${ry * 0.2}`} fill="none" className="i3-shine" strokeWidth="2" strokeLinecap="round" />
    </g>
  );
}

const ART: Record<IllustrationName, (p: string) => ReactElement> = {
  coins: (p) => (
    <>
      <Shadow p={p} />
      <Coin p={p} cx={50} y={86} /><Coin p={p} cx={50} y={74} /><Coin p={p} cx={50} y={62} />
      {/* A coin standing up, seen at an angle */}
      <g>
        <ellipse cx="86" cy="66" rx="15" ry="26" fill={`url(#${p}s)`} />
        <ellipse cx="82" cy="65" rx="15" ry="26" fill={`url(#${p}g)`} />
        <ellipse cx="82" cy="65" rx="10" ry="18" fill="none" className="i3-line" strokeWidth="1.6" />
        <path d="M76 52 q4 -6 10 -4" fill="none" className="i3-shine" strokeWidth="2.2" strokeLinecap="round" />
      </g>
    </>
  ),
  wallet: (p) => (
    <>
      <Shadow p={p} />
      <Coin p={p} cx={70} y={34} r={18} t={5} />
      <rect x="18" y="40" width="80" height="62" rx="12" fill={`url(#${p}n)`} />
      <rect x="22" y="36" width="80" height="62" rx="12" fill={`url(#${p}n)`} className="i3-edge" />
      <path d="M22 50 h80 v10 h-80 z" className="i3-band" />
      <rect x="74" y="58" width="34" height="24" rx="8" fill={`url(#${p}g)`} />
      <circle cx="86" cy="70" r="4" className="i3-dot" />
      <path d="M30 42 h40" className="i3-shine" strokeWidth="2.2" strokeLinecap="round" />
    </>
  ),
  shield: (p) => (
    <>
      <Shadow p={p} rx={34} />
      <path d="M64 14 l36 12 v26 c0 26 -16 42 -36 52 c-20 -10 -36 -26 -36 -52 v-26 z" fill={`url(#${p}s)`} />
      <path d="M58 12 l36 12 v26 c0 26 -16 42 -36 52 c-20 -10 -36 -26 -36 -52 v-26 z" fill={`url(#${p}g)`} />
      <path d="M58 22 l27 9 v19 c0 19 -12 31 -27 39" fill="none" className="i3-shine" strokeWidth="2" strokeLinecap="round" opacity=".6" />
      <path d="M44 56 l10 10 l20 -22" fill="none" className="i3-mark" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  chart: (p) => (
    <>
      <Shadow p={p} rx={46} />
      {[[22, 70, 28], [48, 54, 44], [74, 34, 64]].map(([x, top, h]) => (
        <g key={x}>
          <path d={`M${x} ${top} l18 -7 v${h} l-18 7 z`} fill={`url(#${p}s)`} transform={`translate(18 0)`} />
          <rect x={x} y={top} width="18" height={h} fill={`url(#${p}g)`} />
          <path d={`M${x} ${top} l7 -7 h18 l-7 7 z`} className="i3-top" />
        </g>
      ))}
      <path d="M16 62 L44 44 L62 52 L100 20" fill="none" className="i3-arrow" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M88 18 h14 v14" fill="none" className="i3-arrow" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  idcard: (p) => (
    <>
      <Shadow p={p} rx={44} />
      <g transform="rotate(-8 60 64)">
        <rect x="18" y="36" width="88" height="60" rx="10" fill={`url(#${p}s)`} />
        <rect x="14" y="30" width="88" height="60" rx="10" fill={`url(#${p}n)`} className="i3-edge" />
        <rect x="14" y="30" width="88" height="14" rx="7" fill={`url(#${p}g)`} />
        <circle cx="36" cy="64" r="11" fill={`url(#${p}g)`} />
        <path d="M54 58 h36 M54 68 h28 M54 78 h20" className="i3-text" strokeWidth="4" strokeLinecap="round" />
      </g>
      <circle cx="96" cy="88" r="13" fill={`url(#${p}g)`} />
      <path d="M90 88 l4 4 l8 -8" fill="none" className="i3-mark" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  box: (p) => (
    <>
      <Shadow p={p} rx={42} />
      <path d="M60 46 l36 -14 v42 l-36 16 z" fill={`url(#${p}s)`} />
      <path d="M60 46 l-36 -14 v42 l36 16 z" fill={`url(#${p}n)`} />
      <path d="M24 32 l36 -14 l36 14 l-36 14 z" className="i3-inside" />
      <path d="M24 32 l-10 14 l36 14 l10 -14 z" fill={`url(#${p}g)`} />
      <path d="M96 32 l10 14 l-36 14 l-10 -14 z" fill={`url(#${p}g)`} />
      <circle cx="60" cy="18" r="4" className="i3-dot" /><circle cx="44" cy="10" r="2.5" className="i3-dot" /><circle cx="76" cy="8" r="2" className="i3-dot" />
    </>
  ),
  alert: (p) => (
    <>
      <Shadow p={p} rx={40} />
      <path d="M64 18 l44 78 h-88 z" fill={`url(#${p}s)`} strokeLinejoin="round" />
      <path d="M58 16 q3 -4 6 0 l40 72 q2 5 -3 6 h-80 q-5 -1 -3 -6 z" fill={`url(#${p}g)`} />
      <path d="M60 42 v24" className="i3-mark" strokeWidth="7" strokeLinecap="round" />
      <circle cx="60" cy="80" r="4.5" className="i3-markfill" />
    </>
  ),
  cloud: (p) => (
    <>
      <Shadow p={p} rx={42} />
      <path d="M34 88 a20 20 0 0 1 2 -40 a26 26 0 0 1 50 6 a17 17 0 0 1 2 34 z" fill={`url(#${p}s)`} transform="translate(4 4)" />
      <path d="M34 88 a20 20 0 0 1 2 -40 a26 26 0 0 1 50 6 a17 17 0 0 1 2 34 z" fill={`url(#${p}n)`} className="i3-edge" />
      <path d="M40 54 a18 18 0 0 1 20 -16" fill="none" className="i3-shine" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M26 30 L94 100" className="i3-slash" strokeWidth="7" strokeLinecap="round" />
    </>
  ),
  rocket: (p) => (
    <>
      <Shadow p={p} rx={30} />
      <path d="M60 12 c18 14 22 38 14 64 h-28 c-8 -26 -4 -50 14 -64 z" fill={`url(#${p}n)`} className="i3-edge" />
      <path d="M60 12 c18 14 22 38 14 64 h-14 z" fill={`url(#${p}s)`} opacity=".55" />
      <circle cx="60" cy="42" r="9" fill={`url(#${p}g)`} /><circle cx="60" cy="42" r="5" className="i3-inside" />
      <path d="M46 62 l-14 18 l16 -4 z M74 62 l14 18 l-16 -4 z" fill={`url(#${p}g)`} />
      <path d="M50 80 q10 26 20 0 z" fill={`url(#${p}g)`} className="i3-flame" />
    </>
  ),
};

/** A decorative 3D-style illustration. `size` is the drawn width and height in pixels. */
export function Illustration({ name, size = 120, className }: { name: IllustrationName; size?: number; className?: string }) {
  const p = `i3-${name}-`;
  return (
    <svg className={['h-art3d', className].filter(Boolean).join(' ')} viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" focusable="false">
      <Defs p={p} />
      {ART[name](p)}
    </svg>
  );
}
