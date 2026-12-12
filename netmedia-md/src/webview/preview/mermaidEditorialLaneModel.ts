// Lane diagram model for the editorial pass: step text, subgraph order and shared columns. No DOM.
// A lane chart is a Mermaid flowchart with two subgraphs (lanes) of circle steps; see mermaidEditorialLanes.ts for the drawing.
// Exports: parseStepText(), laneOrder(), assignColumns()

export interface StepText { number: string | null; title: string; sub: string }

/** Rows of a circle's label (one per <br>): an optional step number, a title, then the subtitle. Null without a title. */
export function parseStepText(rows: string[]): StepText | null {
  const lines = rows.map((row) => row.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const number = lines.length > 1 && /^\d{1,2}$/.test(lines[0]) ? lines.shift()! : null;
  const title = lines.shift();
  return title ? { number, title, sub: lines.join(' ') } : null;
}

/** Subgraph ids in source order: the first lane is the top one. */
export function laneOrder(source: string): string[] {
  return [...source.matchAll(/^\s*subgraph\s+([^\s[\]"]+)/gm)].map((match) => match[1]);
}

/**
 * Columns shared by both lanes. An edge between lanes is vertical, so its two steps share a column; an edge inside a lane
 * moves at least one column right. Each step takes the first column its predecessors allow.
 * Null when the chart cannot be drawn that way: an unknown step, a cycle, or two steps of one lane in one column.
 */
export function assignColumns(steps: { id: string; lane: number }[], edges: { from: string; to: string }[]): Map<string, number> | null {
  const lane = new Map(steps.map((step) => [step.id, step.lane]));
  if (edges.some((edge) => !lane.has(edge.from) || !lane.has(edge.to) || edge.from === edge.to)) return null;
  const parent = new Map(steps.map((step) => [step.id, step.id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    return root;
  };
  for (const edge of edges) if (lane.get(edge.from) !== lane.get(edge.to)) parent.set(find(edge.from), find(edge.to));

  const groups = [...new Set(steps.map((step) => find(step.id)))];
  const next = new Map(groups.map((group) => [group, new Set<string>()]));
  const waiting = new Map(groups.map((group) => [group, 0]));
  for (const edge of edges) {
    if (lane.get(edge.from) !== lane.get(edge.to)) continue;
    const from = find(edge.from), to = find(edge.to);
    if (from === to) return null;
    if (!next.get(from)!.has(to)) { next.get(from)!.add(to); waiting.set(to, waiting.get(to)! + 1); }
  }
  const column = new Map(groups.map((group) => [group, 0]));
  const ready = groups.filter((group) => waiting.get(group) === 0);
  let done = 0;
  for (let group = ready.shift(); group !== undefined; group = ready.shift()) {
    done++;
    for (const to of next.get(group)!) {
      column.set(to, Math.max(column.get(to)!, column.get(group)! + 1));
      waiting.set(to, waiting.get(to)! - 1);
      if (waiting.get(to) === 0) ready.push(to);
    }
  }
  if (done !== groups.length) return null;

  const result = new Map(steps.map((step) => [step.id, column.get(find(step.id))!]));
  const taken = new Set<string>();
  for (const step of steps) {
    const key = step.lane + ':' + result.get(step.id);
    if (taken.has(key)) return null;
    taken.add(key);
  }
  return result;
}
