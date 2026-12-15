// Project editor text into Unicode code-point offsets for Web Annotation quote and position selectors.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { BookmarkAnchor } from '../../protocol';
import { prepareElementKey } from './annotationElements';

type Run = { text: number; pos: number; end: number };
type BlockText = { text: string; runs: Run[]; pairs: number[] };
type Segment = { data: BlockText; pos: number; start: number; point: number };
type Quote = NonNullable<BookmarkAnchor['quote']>;
const cache = new WeakMap<PMNode, BlockText>();

/** Last index whose key is at most value. */
function floor<T>(list: readonly T[], value: number, key: (entry: T) => number) {
  let lo = 0, hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (key(list[mid]) <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

function* blockText(root: PMNode): Generator<void, BlockText> {
  const cached = cache.get(root);
  if (cached) return cached;
  const runs: Run[] = [], pairs: number[] = [];
  let text = '', hasBlock = false;
  function* visit(node: PMNode, pos: number): Generator<void> {
    if (node.type.name === 'codeBlock' || node.type.name === 'image') yield* prepareElementKey(node);
    if (node.isTextblock || (node.isLeaf && node.isBlock)) {
      if (hasBlock) text += '\n';
      hasBlock = true;
      if (node.isTextblock) runs.push({ text: text.length, pos: pos + 1, end: pos + 1 });
    }
    if (node.isLeaf) {
      const value = node.text ?? (node.type.name === 'hardBreak' ? '\n' : '\ufffc');
      runs.push({ text: text.length, pos, end: pos + value.length });
      for (let i = 0; i < value.length; i += 2048) {
        const part = value.slice(i, i + 2048);
        for (const match of part.matchAll(/[\uDC00-\uDFFF]/g)) pairs.push(text.length + i + match.index!);
        if (value.length > 2048) yield;
      }
      text += value;
    } else {
      let childPos = pos + 1;
      for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);
        yield* visit(child, childPos);
        childPos += child.nodeSize;
        yield;
      }
    }
  }
  yield* visit(root, 0);
  const data = { text, runs, pairs };
  cache.set(root, data);
  return data;
}

export class AnnotationText {
  private segments: Segment[] = [];
  private length = 0;
  private points = 0;
  private joined = '';
  *append(node: PMNode, pos: number): Generator<void> {
    const data = yield* blockText(node);
    const start = this.length + (this.segments.length ? 1 : 0);
    this.joined += (this.segments.length ? '\n' : '') + data.text;
    const point = this.points + (this.segments.length ? 1 : 0);
    this.segments.push({ data, start, point, pos });
    this.length = start + data.text.length;
    this.points = point + data.text.length - data.pairs.length;
  }
  get text() {
    return this.joined;
  }
  unitAtPos(pos: number): number {
    const s = this.segments[Math.max(0, floor(this.segments, pos, v => v.pos))];
    if (!s) return 0;
    const run = s.data.runs[floor(s.data.runs, pos - s.pos, v => v.pos)];
    return s.start + (run ? run.text + Math.min(pos - s.pos, run.end) - run.pos : 0);
  }
  posAtUnit(unit: number, end = false): number {
    const s = this.segments[Math.max(0, floor(this.segments, unit, v => v.start))];
    const local = unit - s.start;
    const i = floor(s.data.runs, local - (end ? 1 : 0), v => v.text);
    const run = s.data.runs[Math.max(0, i)];
    return s.pos + (run ? run.pos + Math.max(0, Math.min(run.end - run.pos, local - run.text)) : 0);
  }
  pointAtUnit(unit: number) {
    const s = this.segments[Math.max(0, floor(this.segments, unit, v => v.start))];
    const local = unit - s.start;
    return s.point + local - (floor(s.data.pairs, local - 1, v => v) + 1);
  }
  unitAtPoint(point: number) {
    const s = this.segments[Math.max(0, floor(this.segments, point, v => v.point))];
    const local = point - s.point;
    let lo = 0, hi = s.data.pairs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (s.data.pairs[mid] - mid <= local) lo = mid + 1;
      else hi = mid;
    }
    return Math.min(this.length, s.start + local + lo);
  }
  quote(start: number, end: number): Quote {
    const text = this.text;
    return { type: 'TextQuoteSelector', exact: text.slice(start, end),
      prefix: text.slice(this.unitAtPoint(Math.max(0, this.pointAtUnit(start) - 32)), start),
      suffix: text.slice(end, this.unitAtPoint(this.pointAtUnit(end) + 32)) };
  }
  selectors(from: number, to: number) {
    const start = this.unitAtPos(from), end = this.unitAtPos(to);
    if (end <= start) return {};
    const position = { type: 'TextPositionSelector' as const, start: this.pointAtUnit(start), end: this.pointAtUnit(end) };
    if (end - start <= 80) return { quote: this.quote(start, end), position };
    // Two short endpoint quotes identify a long selection without copying the selected document into its sidecar.
    const headEnd = this.unitAtPoint(position.start + 20), tailStart = this.unitAtPoint(position.end - 20);
    return { quote: this.quote(start, headEnd), endQuote: this.quote(tailStart, end), position };
  }
}
