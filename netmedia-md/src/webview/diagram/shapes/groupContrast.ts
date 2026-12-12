// Fits group headings inside their rectangles and repairs contrast against the painted Mermaid fill.
import { clearCaptionCrossings } from './captionClearance';

type Color = [number, number, number, number];
const black: Color = [0, 0, 0, 1];
const white: Color = [255, 255, 255, 1];

function over(color: Color, bg: Color, opacity = 1): Color {
  const alpha = color[3] * opacity;
  return [
    color[0] * alpha + bg[0] * (1 - alpha),
    color[1] * alpha + bg[1] * (1 - alpha),
    color[2] * alpha + bg[2] * (1 - alpha),
    1,
  ];
}

function luminance([r, g, b]: Color): number {
  const linear = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a: Color, b: Color): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const inkOn = (bg: Color) => contrast(black, bg) >= contrast(white, bg) ? '#000' : '#fff';

function encloses(outer: DOMRect, inner: DOMRect): boolean {
  return outer.left <= inner.left && outer.top <= inner.top && outer.right >= inner.right
    && outer.bottom >= inner.bottom && (outer.width > inner.width || outer.height > inner.height);
}

function insetTitle(group: SVGGElement, rect: SVGRectElement, title: SVGGElement): boolean {
  const origin = group.getCTM();
  const transform = title.getCTM();
  if (!origin || !transform) return false;
  const matrix = origin.inverse().multiply(transform);
  // Vertical swimlane captions keep Mermaid's own position.
  if (matrix.b || matrix.c || matrix.a <= 0 || matrix.d <= 0) return false;
  const bounds = rect.getBBox(), text = title.getBBox();
  if (bounds.width <= 24 || !text.width || !text.height) return false;
  const width = text.width * matrix.a;
  const scale = Math.min(1, (bounds.width - 24) / width);
  const x = bounds.x + (bounds.width - width * scale) / 2 - text.x * matrix.a * scale;
  const y = Math.max(matrix.f, bounds.y + 10 - text.y * matrix.d);
  if (Math.abs(x - matrix.e) < 0.5 && y === matrix.f && scale === 1) return false;
  title.setAttribute('transform', `matrix(${matrix.a * scale},0,0,${matrix.d},${x},${y})`);
  return true;
}

export function fixGroupContrast(svg: string, surface: string): string {
  if (!svg.includes('cluster-label')) return svg;
  const frame = document.createElement('div');
  frame.style.cssText = 'position:fixed;inset:0 auto auto 0;visibility:hidden;pointer-events:none';
  frame.innerHTML = svg; // Mermaid's strict-mode, sanitized SVG.
  const groups = [...frame.querySelectorAll<SVGGElement>('g.cluster')];
  const artwork = frame.querySelector('svg');
  if (!groups.length || !artwork) return svg;
  const pixel = document.createElement('canvas');
  pixel.width = pixel.height = 1;
  const context = pixel.getContext('2d', { willReadFrequently: true });
  if (!context) return svg;
  const ctx = context;
  function read(paint: string, style?: CSSStyleDeclaration): Color | undefined {
    if (paint === 'none') return [0, 0, 0, 0];
    if (paint.toLowerCase() === 'currentcolor') paint = style?.color ?? '';
    if (!CSS.supports('color', paint)) return;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = paint;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  }
  const base = over(read(surface) ?? white, white);
  let changed = false;
  const labels: SVGGElement[] = [];
  document.body.append(frame);
  try {
    const backgrounds = new Map<Element, { box?: DOMRect; color?: Color }>();
    for (const group of groups) {
      const rect = group.querySelector<SVGRectElement>(':scope > rect.swimlane-title')
        ?? group.querySelector<SVGRectElement>(':scope > rect');
      const style = rect && getComputedStyle(rect);
      const fill = style && read(style.fill, style);
      const opacity = style ? Number(style.fillOpacity) * Number(style.opacity) : 1;
      const box = rect?.getBoundingClientRect();
      const parent = group.parentElement?.closest('g.cluster');
      // ELK may flatten nested groups into sibling SVG elements.
      const enclosing = parent ? backgrounds.get(parent) : box && [...backgrounds.values()].reverse()
        .find((entry) => entry.box && encloses(entry.box, box));
      const behind = enclosing ? enclosing.color : base;
      const bg = fill && fill[3] * opacity === 1 ? fill : fill && behind ? over(fill, behind, opacity) : undefined;
      backgrounds.set(group, { box, color: bg });
      if (bg && rect && style) {
        const stroke = read(style.stroke, style);
        const alpha = Number(style.strokeOpacity) * Number(style.opacity);
        const visibleInside = stroke && contrast(over(stroke, bg, alpha), bg) >= 3;
        const visibleOutside = stroke && behind && contrast(over(stroke, behind, alpha), behind) >= 3;
        if (!visibleInside && !visibleOutside) {
          rect.style.setProperty('stroke', inkOn(bg), 'important');
          rect.style.setProperty('stroke-opacity', '1', 'important');
          changed = true;
        }
      }
      const label = group.querySelector<SVGGElement>(':scope > .cluster-label');
      if (!label) continue;
      if (rect && insetTitle(group, rect, label)) changed = true;
      labels.push(label);
      for (const title of label.querySelectorAll<SVGElement | HTMLElement>(':is(text, tspan, foreignObject div, foreignObject span, foreignObject p)')) {
        const style = getComputedStyle(title);
        const svgText = title instanceof SVGElement;
        const prop = svgText ? 'fill' : 'color';
        const fg = read(style[prop], style);
        if (bg && fg && contrast(over(fg, bg, svgText ? Number(style.fillOpacity) : 1), bg) >= 4.5) continue;
        const ink = inkOn(bg ?? behind ?? base);
        title.style.setProperty(prop, ink, 'important');
        if (svgText) title.style.setProperty('fill-opacity', '1', 'important');
        if (!bg) {
          const halo = ink === '#000' ? '#fff' : '#000';
          if (svgText) {
            title.style.setProperty('paint-order', 'stroke', 'important');
            title.style.setProperty('stroke', halo, 'important');
            title.style.setProperty('stroke-width', '2px', 'important');
            title.style.setProperty('stroke-linejoin', 'round', 'important');
          } else {
            title.style.setProperty('background-color', halo, 'important');
          }
        }
        changed = true;
      }
    }
    const clipped = clearCaptionCrossings(artwork, labels);
    return changed || clipped ? frame.innerHTML : svg;
  } finally {
    frame.remove();
  }
}
