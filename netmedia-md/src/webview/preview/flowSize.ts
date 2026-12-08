// Wrap and size the steps and decisions of a flowchart, and find its main path (the spine). A port of flow-size.php (Guide renderer r5).
// Depends: flowTypes.ts, flowMetrics.ts, flowWrap.ts, shared/diagramContract.ts (FLOW, FlowMetrics).
// Exports: sizeItem(), sizeItems(), findSpine(), Spine
import { FLOW, type FlowMetrics } from '../../shared/diagramContract';
import { itemIcon, itemWeight, phpRound, type FlowItem, type FlowLink } from './flowTypes';
import { textWidth } from './flowMetrics';
import { wrapBalanced } from './flowWrap';

/** The pattern of a decision chart: one root, a main path, and dead ends (up to two) hanging off decisions. */
export interface Spine { path: FlowItem[]; exits: { item: FlowItem; link: FlowLink; side: -1 | 1 }[] }

const max = (values: number[]) => Math.max(0, ...values);

/** Wrap one item's label to textMax and size its shape around the text. */
export function sizeItem(item: FlowItem, textMax: number, m: FlowMetrics): void {
  const weight = itemWeight(item);
  const measure = (line: string) => textWidth(line, FLOW.textSize, weight);
  item.lines = wrapBalanced(item.words, measure, textMax);
  item.textW = Math.ceil(Math.max(...item.lines.map(measure)));
  item.blockW = Math.ceil(item.textW * m.slack);
  const inner = item.blockW + itemIcon(item, m);
  if (item.diamond) {
    // text must fit the diamond: its width share plus its height share stay within 1; room around it
    const th = item.lines.length * FLOW.lineH;
    item.w = 2 * Math.ceil((inner + FLOW.diamondRatio * th + FLOW.diamondRoom) / 2);
    item.h = 2 * Math.ceil(item.w / FLOW.diamondRatio / 2);
  } else if (item.hex) {
    item.h = Math.max(m.hexMinH, item.lines.length * FLOW.lineH + 36);
    item.w = Math.ceil(inner + 2 * (item.h * FLOW.hexSlant + m.hexInset));
  } else {
    item.h = Math.max(m.boxMinH, item.lines.length * FLOW.lineH + 28);
    item.w = Math.ceil(inner + 2 * m.padX);
  }
}

/** Phone image: wrap an item until it fits maxWidth (a decision also stays under hexMaxWidth); the slant grows with the height, so a few passes. */
function fitItem(item: FlowItem, maxWidth: number, m: FlowMetrics): void {
  const icon = itemIcon(item, m);
  const cap = item.hex ? Math.min(maxWidth, m.hexMaxWidth) : maxWidth;
  for (let pass = 0; pass < 4; pass++) {
    if (item.diamond) {
      sizeItem(item, Math.min(m.hexTextMax, Math.floor((cap * 0.5 - icon) / m.slack)), m);
    } else {
      const chrome = (item.hex ? 2 * ((item.h || m.hexMinH) * FLOW.hexSlant + m.hexInset) : 2 * m.padX) + icon;
      sizeItem(item, Math.min(item.hex ? m.hexTextMax : m.boxTextMax, Math.floor((cap - chrome) / m.slack)), m);
    }
    if (item.w <= cap) return;
  }
}

/** Decisions that stand one per row form a column: they share the widest width (a diamond also the tallest height). */
function equalizeDecisions(items: FlowItem[]): void {
  const hexes = items.filter((i) => i.hex);
  const width = max(hexes.map((i) => i.w)), height = max(hexes.map((i) => i.h));
  for (const hex of hexes) {
    hex.w = width;
    if (hex.diamond) hex.h = height;
  }
}

/** One width for the steps on the spine; decisions stay inside it with an inset, wrapping when they would not fit; side exits share a size. */
function sizeSpine(spine: Spine, m: FlowMetrics): void {
  const { path } = spine;
  let width = Math.max(FLOW.spineMin, ...path.map((i) => (i.hex ? 0 : i.w)));
  for (const item of path) {
    if (!item.hex) continue;
    for (let pass = 0; pass < 3 && item.w > width - 2 * FLOW.hexEdge; pass++) {
      if (item.diamond) { sizeItem(item, Math.floor(item.textW * FLOW.diamondRewrap), m); continue; }
      const room = width - 2 * FLOW.hexEdge - 2 * (item.h * FLOW.hexSlant + m.hexInset) - itemIcon(item, m);
      sizeItem(item, Math.floor(room / m.slack), m);
    }
    width = Math.max(width, item.w + 2 * FLOW.hexEdge); // one very long word: widen the spine instead
  }
  for (const item of path) {
    item.w = item.diamond ? item.w
      : item.hex ? Math.min(width - 2 * FLOW.hexEdge, Math.max(item.w, phpRound(width * FLOW.spineHex))) : width;
  }
  equalizeDecisions(path);
  const side = spine.exits.map((e) => e.item);
  const w = max(side.map((i) => i.w)), h = max(side.map((i) => i.h));
  for (const item of side) { item.w = w; item.h = h; }
}

export function sizeItems(items: FlowItem[], links: FlowLink[], spine: Spine | null, m: FlowMetrics): void {
  const out = new Map<FlowItem, FlowLink[]>();
  for (const l of links) out.set(l.from, [...(out.get(l.from) ?? []), l]);
  const pair = new Set<FlowItem>();
  for (const l of links) if ((out.get(l.from) ?? []).length > 1) pair.add(l.to);
  for (const item of items) {
    item.exit = item.kind === '' && !out.has(item);
    if (m.phone) fitItem(item, pair.has(item) ? Math.floor((m.maxWidth - m.nodeGap) / 2) : m.maxWidth, m);
    else sizeItem(item, item.hex ? m.hexTextMax : item.exit ? m.exitTextMax : m.boxTextMax, m);
  }
  if (spine) { sizeSpine(spine, m); return; }
  // targets of one decision read as a pair: same height, and the same width when both are boxes
  for (const fromLinks of out.values()) {
    const targets = [...new Set(fromLinks.map((l) => l.to))];
    if (targets.length < 2) continue;
    const h = max(targets.map((t) => t.h));
    const boxes = targets.filter((t) => !t.hex);
    const w = max(boxes.map((t) => t.w));
    for (const t of targets) t.h = Math.max(t.h, h);
    for (const t of boxes) t.w = w;
  }
  const rows = new Map<number, FlowItem[]>();
  for (const item of items) rows.set(item.rank, [...(rows.get(item.rank) ?? []), item]);
  equalizeDecisions([...rows.values()].filter((row) => row.length === 1).flat());
  if (m.phone) {
    const boxes = items.filter((i) => pair.has(i) && !i.hex);
    const w = max(boxes.map((i) => i.w));
    for (const box of boxes) box.w = w;
  }
}

/** The pattern of a decision chart, or null when it does not fit: one root, a main path, dead ends (up to two) on decisions. */
export function findSpine(items: FlowItem[], links: FlowLink[]): Spine | null {
  const from = (item: FlowItem) => links.filter((l) => l.from === item);
  const incoming = (item: FlowItem) => links.filter((l) => l.to === item).length;
  const roots = items.filter((i) => incoming(i) === 0);
  if (roots.length !== 1) return null;
  const path = [roots[0]];
  const exits: Spine['exits'] = [];
  let at = roots[0];
  for (;;) {
    const next = from(at);
    if (!next.length) break;
    let main = next[0];
    if (next.length > 1) {
      const dead = next.filter((l) => from(l.to).length === 0 && incoming(l.to) === 1);
      const rest = next.filter((l) => !dead.includes(l));
      if (rest.length !== 1 || dead.length > 2) return null;
      main = rest[0];
      dead.forEach((link, i) => exits.push({ item: link.to, link, side: i === 0 ? -1 : 1 }));
    }
    if (incoming(main.to) !== 1 || path.includes(main.to)) return null;
    path.push(main.to);
    at = main.to;
  }
  return path.length + exits.length === items.length ? { path, exits } : null;
}
