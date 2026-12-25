// Chart screenshot: the chart's candle canvas and its SVG (with its computed colours written inline) drawn onto one
// canvas and saved as a PNG in this browser. Nothing is uploaded anywhere. Uses blob:/data: images only (allowed by the site's CSP).
const PROPS = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'opacity', 'font-family', 'font-size', 'font-weight', 'paint-order', 'display', 'visibility'] as const;

function inline(src: Element, dst: Element) {
  const cs = window.getComputedStyle(src);
  const style = PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(';');
  dst.setAttribute('style', style);
  const a = src.children, b = dst.children;
  for (let i = 0; i < a.length && i < b.length; i++) inline(a[i]!, b[i]!);
}

/** `shared`: for a public link, the customer's own trade lines (positions, orders, alerts with their prices) are left out. */
export async function chartPng(svg: SVGSVGElement, background: string, title: string, shared = false): Promise<Blob | null> {
  const w = svg.width.baseVal.value, h = svg.height.baseVal.value;
  if (!w || !h) return null;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  inline(svg, copy);
  copy.querySelectorAll(shared ? '.ht-hit, .ht-cross, .ht-probe, .ht-pl, .ht-timehit, .ht-vlock' : '.ht-hit, .ht-cross, .ht-probe, .ht-timehit').forEach((n) => n.remove());
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const text = new XMLSerializer().serializeToString(copy);
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error('svg')); img.src = url; });
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale); canvas.height = Math.round((h + 28) * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(scale, scale);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h + 28);
    // The candle layer sits under the SVG, or over it when the series is brought to the front.
    const layer = svg.parentElement?.querySelector<HTMLCanvasElement>('.ht-chart__cv') ?? null;
    const top = Boolean(layer?.classList.contains('is-top'));
    if (layer && !top) ctx.drawImage(layer, 0, 28, w, h);
    ctx.drawImage(img, 0, 28, w, h);
    if (layer && top) ctx.drawImage(layer, 0, 28, w, h);
    ctx.fillStyle = window.getComputedStyle(svg).getPropertyValue('--tm-ink') || '#DBDBDB';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillText(title, 10, 19);
    return await new Promise<Blob | null>((ok) => canvas.toBlob((b) => ok(b), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name.replace(/[^A-Za-z0-9._-]/g, '_');
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2_000);
}
