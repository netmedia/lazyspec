// Graph edit → minimal text edit of the original flowchart block. Diffs `before` against `after` and rewrites only the lines
// (or the single tokens within a line) that the difference touches; every other byte, including RawLines, comments, blank
// lines, indentation and mixed line endings, is kept. `applyGraph(t, g, g) === t`. Also prints new nodes and edges.
import { classicFor, quoteLabel, type Statement } from './lexer';
import { laneStyle, readLaneStyle } from './laneBackground';
import { edgeSetting, scanFlowchart, standaloneCurve, type Scan, type StmtLine } from './parse';
import { EDGE_OPERATORS, type EdgeKind, type GEdge, type GLane, type GNode, type Graph } from './types';

/** Node token without indentation: classic delimiters when the shape has them, else `@{ shape, label }`. */
export function nodeToken(n: GNode): string {
  if (n.implicit && n.label === n.id && n.shape === 'rect') return n.id;
  const c = classicFor(n.shape);
  const label = quoteLabel(n.label);
  return c ? `${n.id}${c[0]}${label}${c[1]}` : `${n.id}@{ shape: ${n.shape}, label: ${label} }`;
}

export function printNode(n: GNode, indent: string): string {
  return indent + nodeToken(n);
}

/** Arrow with its `|label|`; labels with Mermaid-significant characters are quoted. */
export function arrowToken(kind: EdgeKind, label: string, id?: string, operator?: string): string {
  const tok = (id ? id + '@' : '') + (operator ?? EDGE_OPERATORS[kind as keyof typeof EDGE_OPERATORS] ?? kind);
  if (!label) return tok;
  const quoted = /[()[\]{}<>"#;|]/.test(label);
  return quoted ? `${tok}|"${label.replace(/"/g, '#quot;').replace(/\|/g, '#124;')}"|` : `${tok}|${label}|`;
}

export function printEdge(e: GEdge): string {
  return `${e.from} ${arrowToken(e.kind, e.label, e.id, e.operator)} ${e.to}`;
}

type Decision = { kind: 'keep' } | { kind: 'drop' } | { kind: 'bare' } | { kind: 'text'; text: string };
const KEEP: Decision = { kind: 'keep' };

function byKey<T>(items: readonly T[], key: (t: T) => string): Map<string, T> {
  return new Map(items.map((t) => [key(t), t]));
}

/** Rewrite `text` (whose parse is `before`) so that it parses as `after`, touching only the lines that differ. */
export function applyGraph(text: string, before: Graph, after: Graph): string {
  if (before === after) return text;
  const r = scanFlowchart(text);
  if (!r.ok) return text;
  return new Patcher(text, r.scan, before, after).run();
}

class Patcher {
  private readonly repl = new Map<number, string[]>();
  private readonly ins = new Map<number, string[]>();
  private readonly B: Map<string, GNode>;
  private readonly A: Map<string, GNode>;
  private readonly BE: Map<string, GEdge>;
  private readonly AE: Map<string, GEdge>;
  /** Last strict declaration token per node id: `line:index`. */
  private readonly effective = new Map<string, string>();
  /** Lines on which each id appears (statements and raw lines). */
  private readonly seen = new Map<string, Set<number>>();
  private readonly laneContent = new Map<string, string[]>();
  private readonly unit: string;

  constructor(
    private readonly text: string,
    private readonly s: Scan,
    private readonly before: Graph,
    private readonly after: Graph,
  ) {
    this.B = byKey(before.nodes, (n) => n.id);
    this.A = byKey(after.nodes, (n) => n.id);
    this.BE = byKey(before.edges, (e) => e.key);
    this.AE = byKey(after.edges, (e) => e.key);
    this.unit = s.graph.indent;
    const bareSite = new Map<string, string>();
    for (const st of s.stmts) {
      st.stmt.nodes.forEach((t, k) => {
        if (t.decl) this.effective.set(t.id, `${st.line}:${k}`);
        else if (st.stmt.arrows.length === 0) bareSite.set(t.id, `${st.line}:0`);
        this.see(t.id, st.line);
      });
    }
    // A node only ever written as a bare `id` line is "declared" there: a new label rewrites that line in place.
    for (const [id, site] of bareSite) if (!this.effective.has(id)) this.effective.set(id, site);
    for (const [id, ref] of s.rawRefs) this.see(id, ref.line);
  }

  private see(id: string, line: number): void {
    const set = this.seen.get(id) ?? new Set<number>();
    set.add(line);
    this.seen.set(id, set);
  }

  private add(anchor: number, lines: string[]): void {
    if (lines.length) this.ins.set(anchor, [...(this.ins.get(anchor) ?? []), ...lines]);
  }

  private changed(id: string): boolean {
    const b = this.B.get(id);
    const a = this.A.get(id);
    return !!a && !!b && (a.label !== b.label || a.shape !== b.shape);
  }

  private moved(id: string): boolean {
    const b = this.B.get(id);
    const a = this.A.get(id);
    return !!a && !!b && a.lane !== b.lane;
  }

  run(): string {
    this.header();
    this.existingLanes();
    for (const st of this.s.stmts) this.statement(st);
    this.nodeInserts();
    this.newLanes();
    this.newEdges();
    this.edgeCurves();
    this.laneBackgrounds();
    return this.emit();
  }

  private header(): void {
    if (this.after.dir === this.before.dir) return;
    const line = this.s.graph.headerLine;
    const body = this.s.lines[line].body;
    this.repl.set(line, [body.replace(/^(\s*(?:flowchart|graph))(?:\s+(?:TD|TB|LR|RL|BT))?/, `$1 ${this.after.dir}`)]);
  }

  private existingLanes(): void {
    const afterLanes = byKey(this.after.lanes, (l) => l.id);
    for (const b of this.before.lanes) {
      const span = this.s.lanes.get(b.id);
      if (!span) continue;
      const a = afterLanes.get(b.id);
      if (!a) {
        this.repl.set(span.line, []);
        this.repl.set(span.endLine, []);
        if (span.dirLine !== null) this.repl.set(span.dirLine, []);
        continue;
      }
      if (a.label !== b.label) this.repl.set(span.line, [span.indent + laneHeader(a)]);
      if (a.dir !== b.dir) {
        const inner = span.contentIndent ?? span.indent + this.unit;
        if (span.dirLine !== null) {
          const ws = /^[ \t]*/.exec(this.s.lines[span.dirLine].body)![0];
          this.repl.set(span.dirLine, a.dir ? [`${ws}direction ${a.dir}`] : []);
        } else if (a.dir) this.add(span.line, [`${inner}direction ${a.dir}`]);
      }
    }
  }

  private nodeDecision(st: StmtLine, k: number): Decision {
    const t = st.stmt.nodes[k];
    const b = this.B.get(t.id);
    const a = this.A.get(t.id);
    if (!b) return KEEP;
    if (!a) return { kind: 'drop' };
    const mv = this.moved(t.id);
    if (t.decl || this.effective.get(t.id) === `${st.line}:${k}`) {
      if (mv) return { kind: 'bare' };
      if (this.changed(t.id)) return this.effective.get(t.id) === `${st.line}:${k}` ? { kind: 'text', text: nodeToken(a) } : { kind: 'bare' };
      return KEEP;
    }
    return mv && st.stmt.arrows.length === 0 ? { kind: 'bare' } : KEEP;
  }

  private canRewireInPlace(edge: GEdge, source: GEdge): boolean {
    const lane = this.s.stmts.find((line) => line.line === source.line)?.lane;
    return lane === null || (this.A.get(edge.from)?.lane === lane && this.A.get(edge.to)?.lane === lane);
  }

  private edgeDecision(st: StmtLine, k: number): Decision {
    const key = `L${st.line}:${k}`;
    const b = this.BE.get(key);
    if (!b) return KEEP;
    const a = this.AE.get(key);
    if (!a || a.from !== b.from || a.to !== b.to) return { kind: 'drop' };
    if (a.label !== b.label || a.kind !== b.kind || a.id !== b.id) {
      return { kind: 'text', text: arrowToken(a.kind, a.label, a.id, a.operator) };
    }
    return KEEP;
  }

  private statement(st: StmtLine): void {
    const body = this.s.lines[st.line].body;
    const { stmt } = st;
    const nd = stmt.nodes.map((_, k) => this.nodeDecision(st, k));
    const ed = stmt.arrows.map((_, k) => this.edgeDecision(st, k));
    if (nd.every((d) => d.kind === 'keep') && ed.every((d) => d.kind === 'keep')) return;
    if (stmt.arrows.length === 0) {
      const d = nd[0];
      if (d.kind === 'drop' || d.kind === 'bare') this.repl.set(st.line, []);
      else this.repl.set(st.line, [splice(body, 0, body.length, stmt, nd, ed)]);
      return;
    }
    if (!ed.some((d) => d.kind === 'drop')) {
      this.repl.set(st.line, [splice(body, 0, body.length, stmt, nd, ed)]);
      return;
    }
    // Some segments are gone: re-emit the remaining runs and any declaration that lived only in a dropped segment.
    const parts: { at: number; text: string }[] = [];
    const covered = new Set<number>();
    let k = 0;
    while (k < ed.length) {
      if (ed[k].kind === 'drop') {
        k++;
        continue;
      }
      const from = k;
      while (k < ed.length && ed[k].kind !== 'drop') k++;
      for (let x = from; x <= k; x++) covered.add(x);
      const start = stmt.nodes[from].start;
      parts.push({ at: start, text: splice(body, start, stmt.nodes[k].end, stmt, nd, ed) });
    }
    stmt.nodes.forEach((t, x) => {
      if (covered.has(x)) return;
      const d = nd[x];
      if (d.kind === 'drop' || d.kind === 'bare') return;
      if (t.decl) {
        if (parts.some((p) => p.text === (d.kind === 'text' ? d.text : body.slice(t.start, t.end)))) return;
        parts.push({ at: t.start, text: d.kind === 'text' ? d.text : body.slice(t.start, t.end) });
      } else if (this.A.has(t.id) && [...(this.seen.get(t.id) ?? [])].every((l) => l === st.line)) {
        if (!parts.some((p) => p.text === t.id)) parts.push({ at: t.start, text: t.id });
      }
    });
    // Keep a reconnected link at its old source index where possible (linkStyle can address that index).
    stmt.arrows.forEach((token, i) => {
      const key = `L${st.line}:${i}`;
      const before = this.BE.get(key);
      const after = this.AE.get(key);
      if (ed[i].kind === 'drop' && before && after && this.canRewireInPlace(after, before)) {
        parts.push({ at: token.start, text: printEdge(after) });
      }
    });
    parts.sort((p, q) => p.at - q.at);
    this.repl.set(st.line, parts.map((p) => st.indent + p.text));
  }

  /** New nodes, nodes moved to another lane, and implicit nodes that gained a label or shape. */
  private nodeInserts(): void {
    for (const a of this.after.nodes) {
      const b = this.B.get(a.id);
      const eff = this.effective.get(a.id);
      let text: string | null = null;
      if (!b) text = nodeToken(a);
      else if (b.lane !== a.lane) {
        if (this.changed(a.id)) text = nodeToken(a);
        else text = eff ? this.tokenText(eff) : a.implicit ? a.id : nodeToken(a);
      } else if (this.changed(a.id) && !eff) text = nodeToken(a);
      if (text !== null) this.insertNode(a, text);
    }
  }

  private tokenText(eff: string): string {
    const [line, k] = eff.split(':').map(Number);
    const st = this.s.stmts.find((x) => x.line === line)!;
    const t = st.stmt.nodes[k];
    return this.s.lines[line].body.slice(t.start, t.end);
  }

  private insertNode(a: GNode, text: string): void {
    const lane = a.lane;
    if (lane !== null && !this.s.lanes.has(lane)) {
      this.laneContent.set(lane, [...(this.laneContent.get(lane) ?? []), text]);
      return;
    }
    let anchor: number;
    let indent: string;
    const decls = this.s.stmts.filter((st) => st.lane === lane && st.stmt.arrows.length === 0);
    const lastDecl = decls[decls.length - 1];
    if (lane === null) {
      const firstEdge = this.s.stmts.find((st) => st.lane === null && st.stmt.arrows.length > 0);
      anchor = lastDecl ? lastDecl.line : firstEdge ? firstEdge.line - 1 : this.s.graph.headerLine;
      indent = lastDecl ? lastDecl.indent : this.s.topIndent;
    } else {
      const span = this.s.lanes.get(lane)!;
      anchor = lastDecl ? lastDecl.line : (span.dirLine ?? span.line);
      indent = lastDecl ? lastDecl.indent : (span.contentIndent ?? span.indent + this.unit);
    }
    const raw = this.s.rawRefs.get(a.id);
    if (raw && raw.lane === lane && raw.line > anchor) anchor = raw.line;
    this.add(anchor, [indent + text]);
  }

  private topLast(): number {
    let last = this.s.graph.headerLine;
    for (const st of this.s.stmts) if (st.lane === null) last = Math.max(last, st.line);
    for (const l of this.before.lanes) {
      const span = this.s.lanes.get(l.id);
      if (span && l.parent === null) last = Math.max(last, span.endLine);
    }
    return last;
  }

  private newLanes(): void {
    const fresh = this.after.lanes.filter((l) => !this.s.lanes.has(l.id));
    const block = (lane: GLane, ind: string): string[] => [
      ind + laneHeader(lane),
      ...(lane.dir ? [`${ind}${this.unit}direction ${lane.dir}`] : []),
      ...(this.laneContent.get(lane.id) ?? []).map((t) => ind + this.unit + t),
      ...fresh.filter((c) => c.parent === lane.id).flatMap((c) => block(c, ind + this.unit)),
      ind + 'end',
    ];
    const movedInto = new Set(this.after.nodes.filter(node => this.moved(node.id)).map(node => node.lane));
    for (const lane of fresh) {
      if (lane.parent !== null && !this.s.lanes.has(lane.parent)) continue;
      if (lane.parent === null) {
        const firstEdge = this.s.stmts.find((st) => st.lane === null && st.stmt.arrows.length > 0);
        // Mermaid assigns a step to the first subgraph that closes with a reference to it.
        const anchor = movedInto.has(lane.id) ? this.s.graph.headerLine : firstEdge ? firstEdge.line - 1 : this.topLast();
        this.add(anchor, block(lane, this.s.topIndent));
      } else {
        const span = this.s.lanes.get(lane.parent)!;
        const anchor = movedInto.has(lane.id) ? span.line : span.endLine - 1;
        this.add(anchor, block(lane, span.contentIndent ?? span.indent + this.unit));
      }
    }
  }

  private newEdges(): void {
    const added = this.after.edges.filter((e) => {
      const b = this.BE.get(e.key);
      return !b || ((b.from !== e.from || b.to !== e.to) && !this.canRewireInPlace(e, b));
    });
    if (!added.length) return;
    const tops = this.s.stmts.filter((st) => st.lane === null && st.stmt.arrows.length > 0);
    const anchor = tops.length ? tops[tops.length - 1].line : this.topLast();
    const indent = tops.length ? tops[tops.length - 1].indent : this.s.topIndent;
    this.add(anchor, added.map((e) => indent + printEdge(e)));
  }

  private edgeCurves(): void {
    for (const before of this.before.edges) {
      if (!before.id) continue;
      const after = this.AE.get(before.key);
      if (after && after.curve === before.curve) continue;
      for (const line of this.before.raw) {
        const setting = edgeSetting(line.text);
        if (setting?.[1] !== before.id) continue;
        if (standaloneCurve(line.text) || !after) {
          this.repl.set(line.line, []);
        } else if (!after.curve) {
          const value = setting[2].replace(/(^|,)\s*curve\s*:\s*[A-Za-z]+(?=\s*(?:,|$))/, '')
            .replace(/^\s*,/, '');
          if (value !== setting[2]) this.repl.set(line.line, [line.text.replace(setting[2], value)]);
        }
      }
    }
    for (const edge of this.after.edges) {
      if (edge.id && edge.curve && edge.curve !== this.BE.get(edge.key)?.curve) {
        this.add(Math.max(this.topLast(), ...this.before.raw.filter((line) => edgeSetting(line.text)).map((line) => line.line)), [this.s.topIndent + `${edge.id}@{ curve: ${edge.curve} }`]);
      }
    }
  }

  private laneBackgrounds(): void {
    const before = byKey(this.before.lanes, (lane) => lane.id);
    const after = byKey(this.after.lanes, (lane) => lane.id);
    for (const line of this.before.raw) {
      const style = readLaneStyle(line.text);
      if (style && before.has(style.id) && before.get(style.id)?.background !== after.get(style.id)?.background) {
        this.repl.set(line.line, []);
      }
    }
    let last = this.s.lines.length - 1;
    while (last > this.s.graph.headerLine && !this.s.lines[last].body.trim()) last--;
    for (const lane of this.after.lanes) {
      if (lane.background && before.get(lane.id)?.background !== lane.background) {
        this.add(last, [this.s.topIndent + laneStyle(lane.id, lane.background)]);
      }
    }
  }

  private emit(): string {
    if (!this.repl.size && !this.ins.size) return this.text;
    const out: { body: string; term: string }[] = [];
    this.s.lines.forEach((l, i) => {
      const r = this.repl.get(i);
      if (!r) out.push(l);
      else r.forEach((body, k) => out.push({ body, term: k === r.length - 1 ? l.term : '' }));
      for (const body of this.ins.get(i) ?? []) out.push({ body, term: '' });
    });
    const eol = this.s.graph.eol;
    return out.map((l, i) => l.body + (i === out.length - 1 ? '' : l.term || eol)).join('');
  }
}

function laneHeader(l: GLane): string {
  // A plain label can start with a literal backtick. Escape it when it would open a broken Markdown string.
  const brokenMarkdown = l.label.startsWith('`') && (!l.label.endsWith('`') || l.label.length < 2 || l.label.slice(1, -1).includes('`"'));
  const title = brokenMarkdown ? `"#96;${l.label.slice(1).replace(/"/g, '#quot;')}"` : quoteLabel(l.label);
  return /^[^\s[\]"]+$/.test(l.id) ? `subgraph ${l.id} [${title}]` : `subgraph ${title}`;
}

/** body[from, to) with node/arrow tokens replaced per their decisions (other bytes kept). */
function splice(body: string, from: number, to: number, stmt: Statement, nd: Decision[], ed: Decision[]): string {
  const edits: { start: number; end: number; text: string }[] = [];
  stmt.nodes.forEach((t, k) => {
    const d = nd[k];
    if (t.start < from || t.end > to) return;
    if (d.kind === 'text') edits.push({ start: t.start, end: t.end, text: d.text });
    else if (d.kind === 'bare' || d.kind === 'drop') edits.push({ start: t.start, end: t.end, text: t.id });
  });
  stmt.arrows.forEach((a, k) => {
    const d = ed[k];
    if (a.start >= from && a.end <= to && d.kind === 'text') edits.push({ start: a.start, end: a.end, text: d.text });
  });
  edits.sort((x, y) => y.start - x.start);
  let out = body.slice(from, to);
  for (const e of edits) out = out.slice(0, e.start - from) + e.text + out.slice(e.end - from);
  return out;
}
