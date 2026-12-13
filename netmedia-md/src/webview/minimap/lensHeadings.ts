// Fit and paint lens heading labels at their document positions, with level-priority collision handling.
import { firstFrom, type Leaf, type MiniScale } from './geometry';
import type { LensHeadingColours } from './lensHeadingColours';
import { fitHeading, type MeasureLensText } from './lensText';
import type { DocLayout } from './measure';

const PADDING = 2;
const EDGE_BLEED = 20;

export interface LensHeadingStyle {
  family: string;
  sizes: readonly [number, number, number];
  colours: LensHeadingColours;
}

interface Label {
  text: string; font: string; x: number; y: number; level: number;
  left: number; right: number; top: number; bottom: number;
  divider?: { y: number; width: number; colour: string };
}

export function layoutHeadingLabels(
  layout: DocLayout, s: MiniScale, top: number, height: number, columnRight: number, dpr: number,
  style: LensHeadingStyle, measure: MeasureLensText,
): Map<Leaf, Label> {
  const [h1, h2, h3] = style.sizes;
  // Fit the document's H1–H3 size differences into the lens's 10–14px range. H4–H6 share the H3 size.
  const relativeH2 = h1 > h3 ? Math.max(0, Math.min(1, (h2 - h3) / (h1 - h3))) : .5;
  const zoom = Math.max(.95, Math.min(1, layout.bodyLineHeight * s.y / 3));
  const sizes = [14, 10 + 4 * relativeH2, 10].map(size => Math.round(size * zoom * 10) / 10);
  const fonts = sizes.map(size => `600 ${size}px ${style.family}`);
  const snap = (value: number) => Math.round(value * dpr) / dpr;
  const from = (top - EDGE_BLEED) / s.y, to = (top + height + EDGE_BLEED) / s.y;
  const candidates: { leaf: Leaf; label: Label }[] = [];
  for (let i = firstFrom(layout.leaves, from - layout.maxLeafHeight); i < layout.leaves.length && layout.leaves[i].top < to; i++) {
    const leaf = layout.leaves[i];
    const heading = leaf.heading;
    if (!heading) continue;
    const centre = leaf.top + (leaf.padTop + leaf.height - heading.padBottom) / 2;
    if (centre < from || centre >= to) continue;
    const y = snap(centre * s.y);
    const x = snap(Math.max(s.inset, s.inset + leaf.left * s.x));
    const index = Math.min(heading.level, 3) - 1;
    const font = fonts[index], size = sizes[index];
    const widthOf = (value: string) => {
      const box = measure(font, value);
      return Math.max(box.width, box.right);
    };
    const text = fitHeading(heading.text, columnRight - x - PADDING, widthOf);
    if (!text) continue;
    const box = measure(font, text);
    const bottom = y + Math.max(size / 2, box.descent) + PADDING;
    const label: Label = {
      text, font, x, y, level: heading.level,
      left: Math.max(0, x - Math.max(0, box.left) - PADDING),
      right: x + Math.max(box.width, box.right) + PADDING,
      top: y - Math.max(size / 2, box.ascent) - PADDING, bottom,
    };
    if (heading.divider) label.divider = {
      colour: heading.divider, y: Math.ceil((y + box.descent + PADDING) * dpr) / dpr,
      width: Math.min(columnRight - x, leaf.width * s.x),
    };
    candidates.push({ leaf, label });
  }

  // The stable sort preserves document order for headings of the same level.
  candidates.sort((a, b) => a.label.level - b.label.level);
  const accepted: Label[] = [];
  const labels = new Map<Leaf, Label>();
  for (const { leaf, label } of candidates) {
    if (accepted.some(other => label.top < other.bottom && label.bottom > other.top)) continue;
    accepted.push(label);
    const bottom = label.divider ? Math.max(label.bottom, label.divider.y + 1) : label.bottom;
    if (bottom > top && label.top < top + height) labels.set(leaf, label);
  }
  return labels;
}

export function paintHeadingLabels(
  ctx: CanvasRenderingContext2D, labels: Map<Leaf, Label>, colours: LensHeadingColours,
) {
  ctx.textBaseline = 'middle';
  for (const label of labels.values()) {
    ctx.globalAlpha = colours.opacity;
    ctx.fillStyle = colours.backdrop;
    ctx.fillRect(label.left, label.top, label.right - label.left, label.bottom - label.top);
    if (label.divider && label.divider.width > 0) {
      ctx.globalAlpha = .25;
      ctx.fillStyle = label.divider.colour;
      ctx.fillRect(label.x, label.divider.y, label.divider.width, 1);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = label.level <= 3 ? colours.ink : colours.muted;
    ctx.font = label.font;
    ctx.fillText(label.text, label.x, label.y);
  }
}
