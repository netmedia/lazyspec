// "Start with words" and Trace, the two pure helpers behind the smart layer's empty-diagram card and Trace mode.
// wordsToFlowchart: one step per line, a line ending in "?" is a decision, indented "yes: X" / "no: X → Y" lines are its
// branches (→ Y jumps to an existing or new step; a branch without → flows on to the next line). First and last steps
// are terminals. tracePaths: every step and link before and after a step. Pure, no DOM.
import { makeId } from '../model/nodeIds';
import type { Graph } from '../model/types';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const quote = (s: string) => `"${s.replace(/"/g, '#quot;')}"`;

interface Step { id: string; label: string; decision: boolean; terminal: boolean }

/** Mermaid flowchart text from plain lines, or null when there is nothing to draw. */
export function wordsToFlowchart(text: string, dir: 'TD' | 'LR' = 'TD'): string | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim());
  if (!lines.length) return null;
  const steps: Step[] = [];
  const taken = new Set<string>();
  const step = (label: string): Step => {
    const found = steps.find((s) => fold(s.label) === fold(label));
    if (found) return found;
    const s = { id: makeId(label, taken), label, decision: label.trim().endsWith('?'), terminal: false };
    taken.add(s.id);
    steps.push(s);
    return s;
  };
  const edges: { from: string; to: string; label: string }[] = [];
  const link = (from: Step, to: Step, label = '') => { if (!edges.some((e) => e.from === from.id && e.to === to.id)) edges.push({ from: from.id, to: to.id, label }); };

  let open: Step[] = []; // steps whose flow continues into the next top-level line
  let first: Step | undefined, last: Step | undefined, decision: Step | undefined;
  for (const raw of lines) {
    const indented = /^\s/.test(raw);
    const line = raw.trim().replace(/^[-*•]\s+/, '');
    if (indented && decision) {
      const m = /^([^:]{1,24}):\s*(.+)$/.exec(line);
      const label = m ? m[1].trim() : '';
      const [target, jump] = (m ? m[2] : line).split(/\s*(?:→|->)\s*/);
      const t = step(target.trim());
      link(decision, t, label);
      if (jump) link(t, step(jump.trim()));
      else open.push(t);
      continue;
    }
    const s = step(line);
    for (const o of open) link(o, s);
    first ??= s;
    last = s;
    decision = s.decision ? s : undefined;
    open = s.decision ? [] : [s];
  }
  if (first && !first.decision) first.terminal = true;
  if (last && last !== first && !last.decision && !edges.some((e) => e.from === last!.id)) last.terminal = true;
  const shape = (s: Step) => (s.decision ? `{${quote(s.label)}}` : s.terminal ? `([${quote(s.label)}])` : `[${quote(s.label)}]`);
  return [`flowchart ${dir}`,
    ...steps.map((s) => `    ${s.id}${shape(s)}`),
    ...edges.map((e) => `    ${e.from} -->${e.label ? `|${e.label.replace(/\|/g, '')}|` : ''} ${e.to}`),
  ].join('\n');
}

/** Steps and link keys on any path through `id`: everything that leads to it and everything it leads to. */
export function tracePaths(g: Graph, id: string): { nodes: Set<string>; edges: Set<string> } {
  const walk = (start: string, forward: boolean) => {
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) {
      const at = queue.shift()!;
      for (const e of g.edges) {
        const [a, b] = forward ? [e.from, e.to] : [e.to, e.from];
        if (a === at && !seen.has(b)) { seen.add(b); queue.push(b); }
      }
    }
    return seen;
  };
  const down = walk(id, true), up = walk(id, false);
  const edges = new Set(g.edges.filter((e) => (down.has(e.from) && down.has(e.to)) || (up.has(e.from) && up.has(e.to))).map((e) => e.key));
  return { nodes: new Set([...down, ...up]), edges };
}
