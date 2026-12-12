// Align visible text leaves with preserved Markdown within each serialized top-level group.
import type { Node as PMNode } from '@tiptap/pm/model';

interface Run {
  readonly visual: number;
  readonly offset: number;
  readonly end: number;
  readonly size: number;
}

export function ghostMapping(doc: PMNode, body: string, starts: readonly number[], prefixLength: number, crlf: boolean) {
  const groups = new Map<number, { visual: number; text: string }[]>();
  doc.forEach((node, at, i) => {
    const start = starts[i];
    if (start === undefined) return;
    let group = groups.get(start);
    if (!group) groups.set(start, group = []);
    node.descendants((child, inner) => {
      if (child.isText && child.text) group.push({ visual: at + inner + 1, text: child.text });
    });
  });
  const ends = [...groups.keys()];
  const runs: Run[] = [];
  const newlineOffsets: number[] = [];
  if (crlf) for (let at = body.indexOf('\n'); at >= 0; at = body.indexOf('\n', at + 1)) newlineOffsets.push(at);
  function offsetInSource(lfOffset: number) {
    let count = 0;
    let upper = newlineOffsets.length;
    while (count < upper) {
      const mid = (count + upper) >>> 1;
      if (newlineOffsets[mid] < lfOffset) count = mid + 1;
      else upper = mid;
    }
    return prefixLength + lfOffset + count;
  }

  for (const [i, start] of ends.entries()) {
    const group = groups.get(start) ?? [];
    const raw = body.slice(start, ends[i + 1] ?? body.length);
    let cursor = 0;
    const early = group.map(({ text }) => {
      const at = raw.indexOf(text, cursor);
      cursor = at === -1 ? raw.length + 1 : at + text.length;
      return at;
    });
    if (early.includes(-1)) continue;
    cursor = raw.length;
    const safe: Run[] = [];
    for (let j = group.length - 1; j >= 0; j--) {
      const { text, visual } = group[j];
      if (cursor < text.length) break;
      const at = raw.lastIndexOf(text, cursor - text.length);
      if (at === -1) break;
      if (at === early[j]) safe.push({ visual, offset: start + at, end: start + at + text.length, size: text.length });
      cursor = at;
    }
    runs.push(...safe.reverse());
  }

  const sourceOffset = (run: Run, column: number) => offsetInSource(run.offset + column);
  function visualOffset(run: Run, offset: number) {
    let low = 0;
    let high = run.size;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (sourceOffset(run, mid) < offset) low = mid + 1;
      else high = mid;
    }
    return run.visual + low;
  }
  return {
    sourceRange(from: number, to: number) {
      const first = runs.find(r => from >= r.visual && from < r.visual + r.size);
      const last = runs.find(r => to > r.visual && to <= r.visual + r.size);
      if (!first || !last) return undefined;
      return { from: sourceOffset(first, from - first.visual), to: sourceOffset(last, to - last.visual) };
    },
    visualRange(from: number, to: number) {
      const first = runs.find(r => from < offsetInSource(r.end) && to > offsetInSource(r.offset));
      const last = [...runs].reverse().find(r => from < offsetInSource(r.end) && to > offsetInSource(r.offset));
      if (!first || !last) return undefined;
      return { from: visualOffset(first, Math.max(from, offsetInSource(first.offset))), to: visualOffset(last, Math.min(to, offsetInSource(last.end))) };
    },
  };
}

/** Put the card after the last text block touched by the selection. */
export function ghostNotePosition(doc: PMNode, from: number, to: number): number {
  const end = doc.resolve(Math.max(from, to - 1));
  for (let depth = end.depth; depth > 0; depth--) {
    if (end.node(depth).isTextblock) return end.end(depth);
  }
  return to;
}
