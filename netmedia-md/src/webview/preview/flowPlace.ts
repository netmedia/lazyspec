// Positions: the spine with side exits, or the fork layout (decisions fanning out to both sides). A port of flow-place.php (Guide renderer r5).
// Depends: flowTypes.ts, flowSize.ts (Spine), shared/diagramContract.ts · Exports: seed(), placeSpine(), placeFork()
import { FLOW, type FlowMetrics } from '../../shared/diagramContract';
import type { FlowItem, FlowLink } from './flowTypes';
import type { Spine } from './flowSize';

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** A first x for every item: each rank left to right in start order with a node gap, centred on 0. The fork columns read it for roots
 *  and for the sort order; the push-apart pass then settles overlaps. */
export function seed(ranks: FlowItem[][], m: FlowMetrics): void {
  for (const rank of ranks) {
    let x = -(sum(rank.map((i) => i.w)) + m.nodeGap * (rank.length - 1)) / 2;
    for (const item of rank) { item.cx = x + item.w / 2; x += item.w + m.nodeGap; }
  }
}

export function placeSpine(spine: Spine, links: FlowLink[], m: FlowMetrics): void {
  const width = Math.max(...spine.path.map((i) => i.w));
  let top = 0;
  spine.path.forEach((item, index) => {
    item.cx = 0;
    item.cy = top + item.h / 2;
    const next = spine.path[index + 1];
    const labelled = !!next && links.some((l) => l.from === item && l.to === next && l.label !== null);
    top += item.h + (labelled ? m.rankGapLabelled : m.rankGap);
  });
  // the side column clears the longest edge label on the horizontal run
  let gap: number = FLOW.exitGap;
  for (const { link } of spine.exits) {
    if (link.label !== null) gap = Math.max(gap, link.labelW + 2 * FLOW.labelPad + FLOW.exitLabelRoom - (width - link.from.w) / 2);
  }
  for (const { item, link, side } of spine.exits) {
    link.side = side;
    item.cy = link.from.cy;
    item.cx = side * (width / 2 + gap + item.w / 2);
  }
}

/** Decisions fan out symmetrically; a side step that continues returns to the decision's column, so the chart keeps one centred spine
 *  and stays narrow. Merges and anything not placed this way keep their own column. */
function columns(items: FlowItem[], links: FlowLink[], m: FlowMetrics): void {
  const into = new Map<FlowItem, FlowLink[]>();
  const out = new Map<FlowItem, FlowItem[]>();
  for (const l of links) {
    into.set(l.to, [...(into.get(l.to) ?? []), l]);
    const list = out.get(l.from) ?? [];
    if (!list.includes(l.to)) out.set(l.from, [...list, l.to]);
  }
  const anchor = new Map<FlowItem, number>();
  const placed = new Set<FlowItem>();
  const sorted = [...items].sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  for (const item of sorted) {
    if (placed.has(item)) continue;
    const incoming = into.get(item) ?? [];
    const source = incoming[0]?.from ?? null;
    const siblings = source ? (out.get(source) ?? []).length : 0;
    if (incoming.length === 1 && source && siblings >= 2) {
      const row = (out.get(source) ?? []).filter((t) => (into.get(t) ?? []).length === 1 && !placed.has(t)).sort((a, b) => a.cx - b.cx);
      let x = source.cx - (sum(row.map((t) => t.w)) + m.nodeGap * (row.length - 1)) / 2;
      for (const t of row) {
        t.cx = x + t.w / 2;
        x += t.w + m.nodeGap;
        anchor.set(t, source.cx);
        placed.add(t);
      }
    } else if (incoming.length === 1 && source) {
      item.cx = anchor.get(source) ?? source.cx;
      anchor.set(item, item.cx);
    } else if (incoming.length > 1) {
      item.cx = sum(incoming.map((l) => l.from.cx)) / incoming.length;
      anchor.set(item, item.cx);
    } else {
      anchor.set(item, item.cx);
    }
    placed.add(item);
  }
}

/** Rows from the ranks, columns from the fork rules, then side-by-side items are pushed apart (items joined by a vertical line move together). */
export function placeFork(items: FlowItem[], links: FlowLink[], ranks: FlowItem[][], m: FlowMetrics): void {
  let top = 0;
  for (const rank of ranks) {
    const height = Math.max(...rank.map((i) => i.h));
    for (const item of rank) item.cy = top + height / 2;
    top += height + (links.some((l) => l.label !== null && rank.includes(l.from)) ? m.rankGapLabelled : m.rankGap);
  }
  columns(items, links, m);
  const group = new Map<FlowItem, FlowItem>(items.map((i) => [i, i]));
  const root = (i: FlowItem): FlowItem => {
    let g = group.get(i)!;
    while (group.get(g) !== g) g = group.get(g)!;
    return g;
  };
  for (const l of links) if (Math.abs(l.from.cx - l.to.cx) < 1.5) group.set(root(l.to), root(l.from));
  const shift = new Map<FlowItem, number>();
  const at = (i: FlowItem) => i.cx + (shift.get(root(i)) ?? 0);
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (const rank of ranks) {
      const row = [...rank].sort((a, b) => at(a) - at(b));
      for (let i = 1; i < row.length; i++) {
        const a = row[i - 1], b = row[i];
        const need = (a.w + b.w) / 2 + m.nodeGap - (at(b) - at(a));
        if (need <= 0.01 || root(a) === root(b)) continue;
        shift.set(root(a), (shift.get(root(a)) ?? 0) - need / 2);
        shift.set(root(b), (shift.get(root(b)) ?? 0) + need / 2);
        moved = true;
      }
    }
    if (!moved) break;
  }
  for (const item of items) item.cx = at(item);
}
