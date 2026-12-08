// The editorial flowchart layout core, shared types: the items, links and scene one layout run fills in, plus the number rules of the
// Guide image (PHP rounding, the 0.5 px coordinate format). A port of the item/link/scene classes of the Guide renderer r5 (flow-config.php).
// Depends: shared/diagramContract.ts (FLOW, FlowMetrics) · Exports: FlowItem, FlowLink, FlowScene, FlowInput, newItem(), itemIcon(), phpRound(), num()
// DOM-free: the preview, the canvas and the tests all draw from the same layout.
import { FLOW, type FlowMetrics } from '../../shared/diagramContract';

/** What the layout reads from a chart: nodes (shape, class, link icon) and links, in source order. Ids are Mermaid ids. */
export interface FlowInput {
  nodes: { id: string; text: string; shape: 'box' | 'hex' | 'diamond' | 'round'; kind: '' | 'ask' | 'outcome'; linked: boolean }[];
  edges: { from: string; to: string; label: string | null; dotted: boolean; arrow: boolean }[];
}

/** One step or decision. Position and size are filled in by the layout (centre cx, cy). */
export interface FlowItem {
  id: string; hex: boolean; kind: '' | 'ask' | 'outcome'; linked: boolean; words: string[]; rank: number; diamond: boolean; round: boolean;
  lines: string[]; textW: number; blockW: number; cx: number; cy: number; w: number; h: number; exit: boolean;
}

/** One line between two items; side is -1 or 1 for a straight run out of a decision's point to a side exit, else 0. */
export interface FlowLink {
  from: FlowItem; to: FlowItem; label: string | null; dotted: boolean; arrow: boolean;
  side: -1 | 0 | 1; labelW: number; d: string; lx: number; ly: number;
}

/** A laid-out chart in image coordinates (origin top left, width and height whole pixels, positions on a 0.5 px grid). */
/** `originX`/`originY`: where the image's top left lies in layout coordinates (layout = image + origin), which the hand layout is written in. */
export interface FlowScene { width: number; height: number; items: FlowItem[]; links: FlowLink[]; metrics: FlowMetrics; originX: number; originY: number }

export function newItem(n: FlowInput['nodes'][number], rank: number): FlowItem {
  return {
    id: n.id, hex: n.shape === 'hex' || n.shape === 'diamond', kind: n.kind, linked: n.linked, words: n.text.split(/\s+/).filter(Boolean), rank,
    diamond: n.shape === 'diamond', round: n.shape === 'round', lines: [], textW: 0, blockW: 0, cx: 0, cy: 0, w: 0, h: 0, exit: false,
  };
}

/** Width of the link icon and its gap: a decision (diamond) keeps no icon, its link is the hover outline. */
export const itemIcon = (item: FlowItem, m: FlowMetrics): number => (item.linked && !item.diamond ? m.iconGap + FLOW.icon : 0);

/** The label's font weight: decisions semibold, steps regular. */
export const itemWeight = (item: FlowItem): number => (item.kind === 'ask' ? 600 : 400);

/** How far an arrowhead stops before this item's edge: an `outcome` fill has no outline to clear. */
export const itemTipGap = (item: FlowItem): number => (item.kind === 'outcome' ? 0 : FLOW.tipGap);

/** PHP's round(): halves away from zero (Math.round goes toward +Infinity, which differs for negative layout coordinates). */
export const phpRound = (v: number): number => Math.sign(v) * Math.round(Math.abs(v));

/** A coordinate as the SVG writes it: rounded to `step` (0.5 px, 0.1 for text lengths), no leading zero (".5", "-3.5", "12"). */
export function num(v: number, step = 0.5): string {
  const r = phpRound(v / step) * step;
  const s = Number.isInteger(r) ? String(r) : r.toFixed(1).replace(/0+$/, '');
  return s === '-0' ? '0' : s.replace(/^(-?)0\./, '$1.');
}
