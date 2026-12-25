// Chart on the green panel of the split sign-in card (owner, 2026-12-15): faint candles rise one after another, then a
// white price line draws itself over a soft area and ends in a pulsing dot. Decorative only (aria-hidden). Pure SVG and
// CSS (auth-split.css); still with reduced motion.
export function SplitChart() {
  return (
    <svg className="auth-split__chart" viewBox="0 0 600 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="auth-chart-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="1" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g className="auth-split__candles">
        <g className="dn"><line x1="20" y1="188.1" x2="20" y2="216.0" /><rect x="14" y="198.5" width="12" height="6.0" rx="2" /></g>
        <g className="dn"><line x1="56" y1="200.6" x2="56" y2="225.4" /><rect x="50" y="204.8" width="12" height="12.9" rx="2" /></g>
        <g className="dn"><line x1="92" y1="186.7" x2="92" y2="208.8" /><rect x="86" y="197.9" width="12" height="6.0" rx="2" /></g>
        <g className="up"><line x1="128" y1="148.9" x2="128" y2="180.0" /><rect x="122" y="157.2" width="12" height="14.1" rx="2" /></g>
        <g className="up"><line x1="164" y1="146.7" x2="164" y2="179.6" /><rect x="158" y="152.9" width="12" height="15.3" rx="2" /></g>
        <g className="up"><line x1="200" y1="141.3" x2="200" y2="174.4" /><rect x="194" y="151.7" width="12" height="17.6" rx="2" /></g>
        <g className="up"><line x1="236" y1="125.4" x2="236" y2="159.3" /><rect x="230" y="129.4" width="12" height="18.9" rx="2" /></g>
        <g className="up"><line x1="272" y1="104.9" x2="272" y2="143.2" /><rect x="266" y="116.8" width="12" height="15.4" rx="2" /></g>
        <g className="dn"><line x1="308" y1="109.5" x2="308" y2="141.7" /><rect x="302" y="117.8" width="12" height="14.5" rx="2" /></g>
        <g className="dn"><line x1="344" y1="100.6" x2="344" y2="135.5" /><rect x="338" y="110.1" width="12" height="13.6" rx="2" /></g>
        <g className="up"><line x1="380" y1="118.9" x2="380" y2="143.2" /><rect x="374" y="125.8" width="12" height="12.0" rx="2" /></g>
        <g className="up"><line x1="416" y1="75.1" x2="416" y2="111.7" /><rect x="410" y="81.5" width="12" height="21.4" rx="2" /></g>
        <g className="dn"><line x1="452" y1="91.4" x2="452" y2="110.5" /><rect x="446" y="98.1" width="12" height="6.0" rx="2" /></g>
        <g className="up"><line x1="488" y1="85.1" x2="488" y2="105.4" /><rect x="482" y="91.6" width="12" height="6.0" rx="2" /></g>
        <g className="up"><line x1="524" y1="48.6" x2="524" y2="86.3" /><rect x="518" y="60.4" width="12" height="21.7" rx="2" /></g>
        <g className="dn"><line x1="560" y1="86.9" x2="560" y2="111.1" /><rect x="554" y="91.0" width="12" height="9.8" rx="2" /></g>
      </g>
      <path className="auth-split__area" d="M0.0 178.0 C4.2 176.7 16.9 170.7 25.4 170.0 C33.9 169.3 42.3 176.0 50.8 174.0 C59.2 172.0 67.7 159.8 76.2 158.0 C84.6 156.2 93.1 165.0 101.6 163.0 C110.0 161.0 118.5 147.8 127.0 146.0 C135.4 144.2 143.9 155.0 152.3 152.0 C160.8 149.0 169.3 130.3 177.7 128.0 C186.2 125.7 194.7 139.3 203.1 138.0 C211.6 136.7 220.1 121.2 228.5 120.0 C237.0 118.8 245.4 132.3 253.9 131.0 C262.4 129.7 270.8 117.8 279.3 112.0 C287.8 106.2 296.2 96.7 304.7 96.0 C313.2 95.3 321.6 109.0 330.1 108.0 C338.6 107.0 347.0 90.7 355.5 90.0 C363.9 89.3 372.4 105.0 380.9 104.0 C389.3 103.0 397.8 89.7 406.3 84.0 C414.7 78.3 423.2 70.3 431.7 70.0 C440.1 69.7 448.6 83.0 457.0 82.0 C465.5 81.0 474.0 65.3 482.4 64.0 C490.9 62.7 499.4 76.0 507.8 74.0 C516.3 72.0 524.8 54.3 533.2 52.0 C541.7 49.7 550.1 61.7 558.6 60.0 C567.1 58.3 579.8 45.0 584.0 42.0 L584.0 220 L0 220 Z" fill="url(#auth-chart-area)" />
      <path className="auth-split__line" d="M0.0 178.0 C4.2 176.7 16.9 170.7 25.4 170.0 C33.9 169.3 42.3 176.0 50.8 174.0 C59.2 172.0 67.7 159.8 76.2 158.0 C84.6 156.2 93.1 165.0 101.6 163.0 C110.0 161.0 118.5 147.8 127.0 146.0 C135.4 144.2 143.9 155.0 152.3 152.0 C160.8 149.0 169.3 130.3 177.7 128.0 C186.2 125.7 194.7 139.3 203.1 138.0 C211.6 136.7 220.1 121.2 228.5 120.0 C237.0 118.8 245.4 132.3 253.9 131.0 C262.4 129.7 270.8 117.8 279.3 112.0 C287.8 106.2 296.2 96.7 304.7 96.0 C313.2 95.3 321.6 109.0 330.1 108.0 C338.6 107.0 347.0 90.7 355.5 90.0 C363.9 89.3 372.4 105.0 380.9 104.0 C389.3 103.0 397.8 89.7 406.3 84.0 C414.7 78.3 423.2 70.3 431.7 70.0 C440.1 69.7 448.6 83.0 457.0 82.0 C465.5 81.0 474.0 65.3 482.4 64.0 C490.9 62.7 499.4 76.0 507.8 74.0 C516.3 72.0 524.8 54.3 533.2 52.0 C541.7 49.7 550.1 61.7 558.6 60.0 C567.1 58.3 579.8 45.0 584.0 42.0" pathLength={1} />
      <circle className="auth-split__dot-ring" cx="584" cy="42" r="6" />
      <circle className="auth-split__dot" cx="584" cy="42" r="4.5" />
    </svg>
  );
}
