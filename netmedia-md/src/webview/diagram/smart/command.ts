// ⌘K in the diagram editor: turns a short phrase into model edits, using the diagram's own step names. Deterministic, no
// AI and no network: a few verbs ("add, connect, rename, delete"), the words before / after / between / to, and fuzzy
// step matching ("ship" finds "Ship goods", "cek" finds "Ček"). A label ending in "?" becomes a decision. Each suggestion
// is a pure op that DiagramEditor.edit applies as one document edit. Pure, no DOM.
import { addStepAfter, connect, insertBetween, removeNode, setLabel } from '../model/ops';
import type { Graph, GNode, OpResult } from '../model/types';

export interface Suggestion {
  /** What the user reads, e.g. "Add step Quality check between Pick & pack and Ship goods". */
  title: string;
  run: (g: Graph) => Graph | OpResult;
  /** Node to select without editing (Find), when set `run` is a no-op. */
  find?: string;
  /** An editor action instead of a model edit (Tidy, Trace, Start with words), set by the smart layer. */
  action?: () => void;
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/<br\s*\/?>/g, ' ').replace(/\s+/g, ' ').trim();
const plain = (s: string) => s.replace(/<br\s*\/?>/g, ' ');

/** Best step for a name: exact, then starts-with, then contains (folded); ties go to the shorter label. */
export function findStep(g: Graph, name: string): GNode | undefined {
  const q = fold(name);
  if (!q) return undefined;
  const score = (n: GNode) => {
    const l = fold(n.label), id = fold(n.id);
    if (l === q || id === q) return 3;
    if (l.startsWith(q) || id.startsWith(q)) return 2;
    if (l.includes(q)) return 1;
    return 0;
  };
  return g.nodes.map((n) => ({ n, s: score(n) })).filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.n.label.length - b.n.label.length)[0]?.n;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const shapeFor = (label: string) => (label.trim().endsWith('?') ? 'diam' : 'rect');
const kind = (label: string) => (label.trim().endsWith('?') ? 'decision' : 'step');
const label = (raw: string) => capital(raw.trim().replace(/^["“](.*)["”]$/, '$1'));

/** New step after `from`: on its only outgoing link when it has exactly one, else a new branch. */
function after(g: Graph, from: GNode, text: string): Graph | OpResult {
  const out = g.edges.filter((e) => e.from === from.id);
  return out.length === 1 ? insertBetween(g, out[0].key, shapeFor(text), text) : addStepAfter(g, from.id, shapeFor(text), text);
}

/** New step before `to`: on its only incoming link when it has exactly one, else a new step linked into it. */
function before(g: Graph, to: GNode, text: string): Graph | OpResult {
  const inc = g.edges.filter((e) => e.to === to.id);
  if (inc.length === 1) return insertBetween(g, inc[0].key, shapeFor(text), text);
  const added = addStepAfter(g, null, shapeFor(text), text);
  return added.select ? connect(added.graph, added.select, to.id) : added;
}

/** Suggestions for what the user typed, best first. `selected` is the step id the editor has selected, if any. */
export function suggest(g: Graph, input: string, selected: string | null = null): Suggestion[] {
  const text = input.trim().replace(/\s+/g, ' ');
  if (!text) return [];
  const out: Suggestion[] = [];
  const name = (n: GNode) => plain(n.label);
  let m: RegExpMatchArray | null;

  if ((m = /^(?:rename\s+)(.+?)\s+(?:to|as|→)\s+(.+)$/i.exec(text))) {
    const n = findStep(g, m[1]), to = label(m[2]);
    if (n) out.push({ title: `Rename ${name(n)} to ${to}`, run: (x) => setLabel(x, n.id, to) });
  }
  if ((m = /^(?:connect|link|join)\s+(.+?)\s+(?:to|with|and|→|->)\s+(.+)$/i.exec(text)) || (m = /^(.+?)\s*(?:->|→|-->)\s*(.+)$/.exec(text))) {
    const a = findStep(g, m[1]), b = findStep(g, m[2]);
    if (a && b && a !== b) out.push({ title: `Connect ${name(a)} to ${name(b)}`, run: (x) => connect(x, a.id, b.id) });
  }
  if ((m = /^(?:delete|remove)\s+(.+)$/i.exec(text))) {
    const n = findStep(g, m[1]);
    if (n) out.push({ title: `Delete ${name(n)}`, run: (x) => removeNode(x, n.id) });
  }
  const body = text.replace(/^(?:add|insert|new)\s+(?:a\s+|an\s+)?(?:step\s+|decision\s+)?/i, '');
  if ((m = /^(.+?)\s+between\s+(.+?)\s+and\s+(.+)$/i.exec(body))) {
    const a = findStep(g, m[2]), b = findStep(g, m[3]);
    const edge = a && b && g.edges.find((e) => e.from === a.id && e.to === b.id);
    const l = label(m[1]);
    if (a && b && edge) out.push({ title: `Add ${kind(l)} ${l} between ${name(a)} and ${name(b)}`, run: (x) => insertBetween(x, edge.key, shapeFor(l), l) });
  }
  if ((m = /^(.+?)\s+(before|after)\s+(.+)$/i.exec(body))) {
    const n = findStep(g, m[3]);
    const l = label(m[1]);
    if (n) {
      const isAfter = m[2].toLowerCase() === 'after';
      const out1 = g.edges.filter((e) => (isAfter ? e.from : e.to) === n.id);
      const other = out1.length === 1 && g.nodes.find((x) => x.id === (isAfter ? out1[0].to : out1[0].from));
      const where = other ? `between ${isAfter ? name(n) : name(other)} and ${isAfter ? name(other) : name(n)}` : `${m[2].toLowerCase()} ${name(n)}`;
      out.push({ title: `Add ${kind(l)} ${l} ${where}`, run: (x) => (isAfter ? after(x, n, l) : before(x, n, l)) });
    }
  }
  if (!out.length) {
    const hit = findStep(g, text);
    if (hit) out.push({ title: `Find ${name(hit)}`, run: (x) => x, find: hit.id });
    const sel = selected ? g.nodes.find((n) => n.id === selected) : undefined;
    const l = label(body);
    if (sel) out.push({ title: `Add ${kind(l)} ${l} after ${name(sel)}`, run: (x) => after(x, sel, l) });
    else out.push({ title: `Add ${kind(l)} ${l}`, run: (x) => addStepAfter(x, null, shapeFor(l), l) });
  }
  return out;
}
