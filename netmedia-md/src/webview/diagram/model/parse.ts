// Mermaid flowchart text → Graph (types.ts). Owns the line scan: header, subgraph/end/direction structure, statement lines via
// lexer.ts, RawLines for everything the model does not interpret, and the per-line token spans patch.ts needs to rewrite
// only touched lines (`scanFlowchart`), and a small memo for the per-keystroke callers (`parseFlowchartCached`).
// Never throws: unsupported input is `{ ok: false, reason }`.
import { directiveRefs, lexStatement, looseRefs, unescapeLabel, type NodeDecl, type Statement } from './lexer';
import { readLaneStyle } from './laneBackground';
import { CURVES, type Curve, type Direction, type GEdge, type GLane, type GNode, type Graph, type ParseResult, type RawLine } from './types';

/** One physical line and its own terminator ('' for the last line). */
export interface SrcLine {
  body: string;
  term: string;
}
export interface StmtLine {
  line: number;
  lane: string | null;
  indent: string;
  stmt: Statement;
}
export interface LaneSpan {
  id: string;
  line: number;
  endLine: number;
  dirLine: number | null;
  /** Indentation of the `subgraph` line, and of its first child line (null when empty). */
  indent: string;
  contentIndent: string | null;
}
export interface Scan {
  graph: Graph;
  lines: SrcLine[];
  stmts: StmtLine[];
  lanes: Map<string, LaneSpan>;
  /** Last raw line that mentions a node, per node id (a declaration added later must come after it to win). */
  rawRefs: Map<string, { line: number; lane: string | null }>;
  /** Every node id a raw line names (raw statements and `class`/`style`/`click` targets): removing such a node visually
   *  would leave it behind in that line. */
  rawIds: Set<string>;
  /** Indentation of top-level statements. */
  topIndent: string;
}
export type ScanResult = { ok: true; scan: Scan } | { ok: false; reason: string };

export function splitLines(text: string): SrcLine[] {
  const out: SrcLine[] = [];
  const re = /\r?\n/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push({ body: text.slice(last, m.index), term: m[0] });
    last = m.index + m[0].length;
  }
  out.push({ body: text.slice(last), term: '' });
  return out;
}

export const edgeSetting = (body: string) => /^\s*([\p{L}\p{N}_-]+)@\{(.+)\}\s*;?\s*$/u.exec(body);
export function standaloneCurve(body: string): { id: string; curve: Curve } | null {
  const setting = edgeSetting(body);
  const curve = setting && /^\s*curve\s*:\s*([A-Za-z]+)\s*$/.exec(setting[2])?.[1];
  return setting && CURVES.includes(curve as Curve) ? { id: setting[1], curve: curve as Curve } : null;
}

const HEADER = /^\s*(flowchart|graph)(?:\s+(TD|TB|LR|RL|BT))?\s*;?\s*$/;
const RAW_PREFIX = /^(?:%%|classDef\b|class\b|style\b|linkStyle\b|click\b|accTitle\b|accDescr\b)/;
const leadingWs = (s: string): string => /^[ \t]*/.exec(s)![0];
/** A statement continues on the next line while a quote or an `@{` is still open. */
const unbalanced = (s: string): boolean => (s.split('"').length - 1) % 2 === 1 || s.lastIndexOf('@{') > s.lastIndexOf('}');

interface NodeAcc extends GNode {
  rawDecl: boolean;
}

export function parseFlowchart(text: string): ParseResult {
  const r = scanFlowchart(text);
  return r.ok ? { ok: true, graph: r.scan.graph } : r;
}

/** Blank lines, an optional `---` frontmatter and `%%` lines, then the flowchart/graph keyword. Lenient on purpose: it only
 *  lets `parseFlowchartCached` skip blocks that can never be flowcharts (sequence, class, pie …). */
const FLOW_START = /^\s*(?:---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?[ \t]*---[ \t]*(?:\r?\n|$))?(?:\s*%%[^\n]*(?:\n|$))*\s*(?:flowchart|graph)\b/;
const MEMO_SIZE = 8;
const memo = new Map<string, ParseResult>();

/** parseFlowchart for callers that run on every keystroke (preview "Edit diagram", render styling): the last few texts are
 *  remembered, and blocks that do not start with flowchart/graph are not parsed at all. Results are shared: never mutate. */
export function parseFlowchartCached(text: string): ParseResult {
  const hit = memo.get(text);
  if (hit) {
    memo.delete(text);
    memo.set(text, hit);
    return hit;
  }
  const r: ParseResult = FLOW_START.test(text) ? parseFlowchart(text) : { ok: false, reason: 'Only flowcharts can be edited visually.' };
  memo.set(text, r);
  if (memo.size > MEMO_SIZE) memo.delete(memo.keys().next().value!);
  return r;
}

export function scanFlowchart(text: string): ScanResult {
  try {
    return scan(text);
  } catch (e) {
    return { ok: false, reason: `Could not read the diagram (${e instanceof Error ? e.message : String(e)})` };
  }
}

function parseSubgraph(t: string, seq: number): { id: string; label: string } {
  const rest = t.slice('subgraph'.length).trim().replace(/;$/, '').trim();
  let m: RegExpExecArray | null;
  if ((m = /^([^\s[\]"]+)\s*\[\s*"(.*)"\s*\]$/.exec(rest))) {
    const md = m[2].startsWith('`') && m[2].endsWith('`');
    return { id: m[1], label: md ? m[2] : unescapeLabel(m[2].replace(/^#96;/, '`')) };
  }
  if ((m = /^([^\s[\]"]+)\s*\[(.*)\]$/.exec(rest))) return { id: m[1], label: unescapeLabel(m[2].trim()) };
  if ((m = /^"(.*)"$/.exec(rest))) return { id: unescapeLabel(m[1]), label: unescapeLabel(m[1]) };
  if (rest) return { id: rest, label: rest };
  return { id: `subGraph${seq}`, label: '' };
}

function scan(text: string): ScanResult {
  const lines = splitLines(text);
  const eol = (lines.find((l) => l.term)?.term ?? '\n') as '\n' | '\r\n';
  const raw: RawLine[] = [];
  const n = lines.length;
  let i = 0;
  while (i < n && !lines[i].body.trim()) i++;
  if (i < n && lines[i].body.trim() === '---') {
    raw.push({ line: i, text: lines[i].body, lane: null });
    for (i++; i < n && lines[i].body.trim() !== '---'; i++) raw.push({ line: i, text: lines[i].body, lane: null });
    if (i >= n) return { ok: false, reason: 'The frontmatter (---) is not closed.' };
    raw.push({ line: i, text: lines[i].body, lane: null });
    i++;
  }
  for (; i < n; i++) {
    const t = lines[i].body.trim();
    if (!t) continue;
    if (!t.startsWith('%%')) break;
    raw.push({ line: i, text: lines[i].body, lane: null });
  }
  if (i >= n) return { ok: false, reason: 'The diagram is empty.' };
  const h = HEADER.exec(lines[i].body);
  if (!h) {
    const word = lines[i].body.trim().split(/[\s;]/)[0];
    return /^(flowchart|graph)/.test(word)
      ? { ok: false, reason: `This flowchart header is not supported by the visual editor: ${lines[i].body.trim()}` }
      : { ok: false, reason: `Only flowcharts can be edited visually (this is ${word}).` };
  }
  const headerLine = i;
  const headerIndent = leadingWs(lines[i].body);

  const nodes = new Map<string, NodeAcc>();
  const edges: GEdge[] = [];
  const lanes: GLane[] = [];
  const spans = new Map<string, LaneSpan>();
  const stmts: StmtLine[] = [];
  const rawRefs = new Map<string, { line: number; lane: string | null }>();
  const rawIds = new Set<string>();
  const edgeIds = new Set<string>();
  const stack: string[] = [];
  let topIndent: string | null = null;
  let laneSeq = 0;
  const closedLaneOrder = new Map<string, number>();
  const memberships = new Map<string, Set<string>>();

  const touch = (id: string, lane: string | null): NodeAcc => {
    let node = nodes.get(id);
    if (!node) {
      node = { id, label: id, shape: 'rect', syntax: 'classic', lane: null, implicit: true, line: null, rawDecl: false };
      nodes.set(id, node);
    }
    if (lane !== null) {
      const groups = memberships.get(id) ?? new Set<string>();
      groups.add(lane);
      memberships.set(id, groups);
    }
    return node;
  };
  const declare = (node: NodeAcc, d: NodeDecl, line: number): void => {
    Object.assign(node, { label: d.label, shape: d.shape, syntax: d.syntax, implicit: false, line, rawDecl: false });
  };
  /** Keep lines from..to verbatim. A raw statement must name at least one node, else false (the block stays source-only:
   *  the editor must never show nodes it cannot select or keep in sync). */
  const addRaw = (from: number, to: number, lane: string | null, stmtText: string | null): boolean => {
    for (let k = from; k <= to; k++) raw.push({ line: k, text: lines[k].body, lane });
    if (stmtText === null) {
      directiveRefs(lines[from].body)?.ids.forEach((id) => rawIds.add(id));
      return true;
    }
    const strict = lexStatement(stmtText);
    const refs = strict ? { nodes: strict.nodes, edgeIds: [] as string[] } : looseRefs(stmtText);
    if (!refs || !refs.nodes.length) return false;
    refs.edgeIds.forEach((e) => edgeIds.add(e));
    for (const ref of refs.nodes) {
      const node = touch(ref.id, lane);
      if (ref.decl && (node.implicit || node.rawDecl)) {
        Object.assign(node, { label: ref.decl.label, shape: ref.decl.shape, syntax: ref.decl.syntax, rawDecl: true });
      }
      rawRefs.set(ref.id, { line: to, lane });
      rawIds.add(ref.id);
    }
    return true;
  };

  for (i = headerLine + 1; i < n; i++) {
    const body = lines[i].body;
    const t = body.trim();
    if (!t) continue;
    const lane = stack.length ? stack[stack.length - 1] : null;
    const indent = leadingWs(body);
    if (/^end\s*;?$/.test(t)) {
      const id = stack.pop();
      if (id === undefined) return { ok: false, reason: `Line ${i + 1}: "end" without a matching subgraph.` };
      closedLaneOrder.set(id, i);
      spans.get(id)!.endLine = i;
      lanes.find((l) => l.id === id)!.endLine = i;
      continue;
    }
    if (lane !== null && spans.get(lane)!.contentIndent === null) spans.get(lane)!.contentIndent = indent;
    if (/^subgraph(?:\s|$)/.test(t)) {
      const { id, label } = parseSubgraph(t, laneSeq++);
      if (spans.has(id)) return { ok: false, reason: `Subgraph "${id}" is declared twice.` };
      if (lane === null && topIndent === null) topIndent = indent;
      lanes.push({ id, label, parent: lane, dir: null, line: i, endLine: null });
      spans.set(id, { id, line: i, endLine: -1, dirLine: null, indent, contentIndent: null });
      stack.push(id);
      continue;
    }
    const dm = /^direction\s+(TD|TB|LR|RL|BT)\s*;?$/.exec(t);
    if (dm && lane !== null && spans.get(lane)!.dirLine === null) {
      lanes.find((l) => l.id === lane)!.dir = dm[1] as Direction;
      spans.get(lane)!.dirLine = i;
      continue;
    }
    if (dm || RAW_PREFIX.test(t)) {
      addRaw(i, i, lane, null);
      continue;
    }
    const stmt = lexStatement(body);
    if (stmt) {
      if (lane === null && topIndent === null) topIndent = indent;
      stmts.push({ line: i, lane, indent, stmt });
      for (const tok of stmt.nodes) {
        const node = touch(tok.id, lane);
        if (tok.decl) declare(node, tok.decl, i);
      }
      stmt.arrows.forEach((a, k) => {
        edges.push({ key: `L${i}:${k}`, from: stmt.nodes[k].id, to: stmt.nodes[k + 1].id, label: a.label, kind: a.kind, line: i, ...(a.id ? { id: a.id } : {}), ...(a.operator ? { operator: a.operator } : {}) });
      });
      continue;
    }
    let j = i;
    let joined = body;
    while (unbalanced(joined) && j + 1 < n) joined += '\n' + lines[++j].body;
    if (!addRaw(i, j, lane, joined)) return { ok: false, reason: `Line ${i + 1} is not something the visual editor can read: ${t}` };
    i = j;
  }
  if (stack.length) return { ok: false, reason: `Subgraph "${stack[stack.length - 1]}" has no "end".` };

  // A declaration after an explicitly named link describes the link, even when it also sets animation.
  const namedEdges = new Map(edges.flatMap((edge) => edge.id ? [[edge.id, edge] as const] : []));
  for (const line of raw) {
    const setting = edgeSetting(line.text);
    const edge = setting && namedEdges.get(setting[1]);
    const value = setting && /(?:^|,)\s*curve\s*:\s*([A-Za-z]+)\s*(?:,|$)/.exec(setting[2])?.[1];
    if (edge && setting && value && CURVES.includes(value as Curve)) edge.curve = value as Curve;
    if (edge?.id) edgeIds.add(edge.id);
  }
  const backgrounds = new Map(raw.flatMap(({ text }) => {
    const style = readLaneStyle(text);
    return style ? [[style.id, style.preset] as const] : [];
  }));
  for (const lane of lanes) {
    const background = backgrounds.get(lane.id);
    if (background) lane.background = background;
  }
  const laneIds = new Set(spans.keys());
  const graphNodes: GNode[] = [];
  for (const node of nodes.values()) {
    if (laneIds.has(node.id) || (node.implicit && edgeIds.has(node.id))) continue;
    // Mermaid claims a step when its first containing subgraph closes, including a nested subgraph.
    let first = Infinity;
    for (const lane of memberships.get(node.id) ?? []) {
      const end = closedLaneOrder.get(lane) ?? Infinity;
      if (end < first) { first = end; node.lane = lane; }
    }
    const { rawDecl: _drop, ...g } = node;
    graphNodes.push(g);
  }
  const unit = indentUnit(lines, headerLine, headerIndent.length);
  const graph: Graph = {
    keyword: h[1] as Graph['keyword'],
    dir: (h[2] ?? 'TD') as Direction,
    headerLine,
    nodes: graphNodes,
    edges,
    lanes,
    raw,
    indent: unit,
    eol,
  };
  return { ok: true, scan: { graph, lines, stmts, lanes: spans, rawRefs, rawIds, topIndent: topIndent ?? headerIndent + unit } };
}

/** Smallest positive indentation step below the header, as written (spaces or tabs); four spaces when there is none. */
function indentUnit(lines: SrcLine[], headerLine: number, base: number): string {
  let best: string | null = null;
  for (let k = headerLine + 1; k < lines.length; k++) {
    if (!lines[k].body.trim()) continue;
    const ws = leadingWs(lines[k].body);
    if (ws.length <= base) continue;
    const step = ws.slice(base);
    if (best === null || step.length < best.length) best = step;
  }
  return best ?? '    ';
}
