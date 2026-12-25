// Trade animation 2 on the green panel of the split sign-in card (owner, 2026-12-15): white candles build one after
// another from left to right, a soft moving-average line draws over them, and a dashed price line marks the last
// close; then it fades out left to right and starts again (12 s). Decorative only (aria-hidden). Pure SVG and CSS
// (auth-split.css). Trade animation 1 is SplitChart in split-chart.tsx (flag auth.trade_animation_2 off).
export function SplitChart2() {
  return (
    <svg className="auth-split__chart auth-split__t2" viewBox="0 0 600 220" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
      <line className="auth-split__t2-price" x1="0" y1="52.0" x2="600" y2="52.0" />
      <g className="auth-split__t2-candles">
        <g className="up"><line x1="11.5" y1="180.6" x2="11.5" y2="202.0" /><rect x="5.5" y="188.0" width="12" height="8.0" rx="1.5" /></g>
        <g className="up"><line x1="34.6" y1="169.5" x2="34.6" y2="193.0" /><rect x="28.6" y="176.0" width="12" height="11.4" rx="1.5" /></g>
        <g className="dn"><line x1="57.7" y1="161.2" x2="57.7" y2="195.0" /><rect x="51.7" y="175.4" width="12" height="6.6" rx="1.5" /></g>
        <g className="up"><line x1="80.8" y1="158.8" x2="80.8" y2="194.0" /><rect x="74.8" y="166.0" width="12" height="17.6" rx="1.5" /></g>
        <g className="up"><line x1="103.8" y1="151.3" x2="103.8" y2="170.7" /><rect x="97.8" y="158.0" width="12" height="6.7" rx="1.5" /></g>
        <g className="dn"><line x1="126.9" y1="142.0" x2="126.9" y2="183.3" /><rect x="120.9" y="156.3" width="12" height="13.7" rx="1.5" /></g>
        <g className="up"><line x1="150.0" y1="137.0" x2="150.0" y2="178.8" /><rect x="144.0" y="150.0" width="12" height="21.8" rx="1.5" /></g>
        <g className="up"><line x1="173.1" y1="130.7" x2="173.1" y2="161.2" /><rect x="167.1" y="142.0" width="12" height="6.9" rx="1.5" /></g>
        <g className="dn"><line x1="196.2" y1="130.3" x2="196.2" y2="159.9" /><rect x="190.2" y="144.1" width="12" height="9.9" rx="1.5" /></g>
        <g className="up"><line x1="219.2" y1="124.3" x2="219.2" y2="164.7" /><rect x="213.2" y="136.0" width="12" height="18.6" rx="1.5" /></g>
        <g className="up"><line x1="242.3" y1="118.3" x2="242.3" y2="140.0" /><rect x="236.3" y="128.0" width="12" height="6.1" rx="1.5" /></g>
        <g className="dn"><line x1="265.4" y1="117.0" x2="265.4" y2="150.5" /><rect x="259.4" y="130.6" width="12" height="9.4" rx="1.5" /></g>
        <g className="dn"><line x1="288.5" y1="124.7" x2="288.5" y2="156.7" /><rect x="282.5" y="138.8" width="12" height="7.2" rx="1.5" /></g>
        <g className="up"><line x1="311.5" y1="118.5" x2="311.5" y2="158.4" /><rect x="305.5" y="132.0" width="12" height="16.3" rx="1.5" /></g>
        <g className="up"><line x1="334.6" y1="107.0" x2="334.6" y2="140.8" /><rect x="328.6" y="118.0" width="12" height="13.5" rx="1.5" /></g>
        <g className="up"><line x1="357.7" y1="101.9" x2="357.7" y2="129.1" /><rect x="351.7" y="110.0" width="12" height="6.0" rx="1.5" /></g>
        <g className="dn"><line x1="380.8" y1="101.8" x2="380.8" y2="135.3" /><rect x="374.8" y="107.3" width="12" height="16.7" rx="1.5" /></g>
        <g className="up"><line x1="403.8" y1="93.7" x2="403.8" y2="132.4" /><rect x="397.8" y="104.0" width="12" height="18.7" rx="1.5" /></g>
        <g className="up"><line x1="426.9" y1="81.0" x2="426.9" y2="110.0" /><rect x="420.9" y="96.0" width="12" height="7.1" rx="1.5" /></g>
        <g className="dn"><line x1="450.0" y1="88.5" x2="450.0" y2="119.3" /><rect x="444.0" y="95.5" width="12" height="12.5" rx="1.5" /></g>
        <g className="up"><line x1="473.1" y1="81.4" x2="473.1" y2="119.1" /><rect x="467.1" y="90.0" width="12" height="16.7" rx="1.5" /></g>
        <g className="up"><line x1="496.2" y1="71.4" x2="496.2" y2="103.0" /><rect x="490.2" y="82.0" width="12" height="6.9" rx="1.5" /></g>
        <g className="dn"><line x1="519.2" y1="74.0" x2="519.2" y2="101.3" /><rect x="513.2" y="79.6" width="12" height="14.4" rx="1.5" /></g>
        <g className="up"><line x1="542.3" y1="62.8" x2="542.3" y2="103.0" /><rect x="536.3" y="74.0" width="12" height="21.6" rx="1.5" /></g>
        <g className="up"><line x1="565.4" y1="57.2" x2="565.4" y2="82.6" /><rect x="559.4" y="64.0" width="12" height="9.0" rx="1.5" /></g>
        <g className="up"><line x1="588.5" y1="40.0" x2="588.5" y2="75.2" /><rect x="582.5" y="52.0" width="12" height="9.3" rx="1.5" /></g>
      </g>
      <path className="auth-split__t2-ma" d="M11.5 194.0 C15.4 193.0 26.9 189.0 34.6 188.0 C42.3 187.0 50.0 188.7 57.7 188.0 C65.4 187.3 73.1 185.9 80.8 184.0 C88.5 182.1 96.2 178.0 103.8 176.5 C111.5 175.0 119.2 176.6 126.9 175.0 C134.6 173.4 142.3 169.3 150.0 167.0 C157.7 164.7 165.4 162.2 173.1 161.0 C180.8 159.8 188.5 161.6 196.2 160.0 C203.8 158.4 211.5 153.8 219.2 151.5 C226.9 149.2 234.6 147.0 242.3 146.0 C250.0 145.0 257.7 145.9 265.4 145.5 C273.1 145.1 280.8 144.0 288.5 143.5 C296.2 143.0 303.8 143.1 311.5 142.5 C319.2 141.9 326.9 141.7 334.6 140.0 C342.3 138.3 350.0 134.7 357.7 132.5 C365.4 130.3 373.1 129.1 380.8 127.0 C388.5 124.9 396.2 122.1 403.8 120.0 C411.5 117.9 419.2 115.5 426.9 114.5 C434.6 113.5 442.3 115.5 450.0 114.0 C457.7 112.5 465.4 107.8 473.1 105.5 C480.8 103.2 488.5 101.0 496.2 100.0 C503.8 99.0 511.5 101.0 519.2 99.5 C526.9 98.0 534.6 93.5 542.3 91.0 C550.0 88.5 557.7 86.8 565.4 84.5 C573.1 82.2 584.6 78.2 588.5 77.0" pathLength={1} />
    </svg>
  );
}
