// Plain text of a document range for croat, with the way back: croat's UTF-16 offsets → ProseMirror positions.
// Code (blocks, inline code), raw markdown and other atoms are not proofread: they become placeholders, and an edit that
// touches one is dropped. Edits become findings (findings.ts); applying them is one transaction there.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { CroatEdit } from '../../protocol';

interface Seg {
  /** Offsets in `text` (UTF-16). */
  t0: number;
  t1: number;
  /** Document position of the segment's first character. */
  p0: number;
  /** Real text that croat may edit (false: placeholder). */
  editable: boolean;
}

export interface TextMap {
  text: string;
  /** Document range of croat's [start, end), or null when it touches a placeholder, a block boundary or no longer matches `original`. */
  resolve(e: CroatEdit): { from: number; to: number } | null;
}

const isCode = (n: PMNode) => n.type.spec.code === true || n.type.name === 'rawBlock';

export function textMap(doc: PMNode, from: number, to: number): TextMap {
  const segs: Seg[] = [];
  let text = '';
  const add = (s: string, p0: number, editable: boolean) => { segs.push({ t0: text.length, t1: text.length + s.length, p0, editable }); text += s; };
  doc.nodesBetween(from, to, (node, pos) => {
    if (isCode(node)) { if (text) add('\n', pos, false); add('kod', pos, false); return false; }
    if (node.isText) {
      const a = Math.max(from, pos), b = Math.min(to, pos + node.nodeSize);
      if (b > a) {
        const s = node.text!.slice(a - pos, b - pos);
        if (node.marks.some((m) => m.type.name === 'code')) add('kod', a, false); // a neutral Croatian word stands in for code
        else add(s, a, true);
      }
      return false;
    }
    if (node.isTextblock) { if (text) add('\n', pos, false); return true; }
    if (node.isInline && node.isAtom) { add(node.type.name === 'hardBreak' ? '\n' : '￼', pos, false); return false; }
    return true;
  });

  return {
    text,
    resolve(e) {
      const { start: s, end: t } = e;
      if (s < 0 || t < s || t > text.length) return null;
      // the segment holding each end; an end on a boundary belongs to the segment it touches from inside
      const i = segs.findIndex((g) => (s === t ? g.t0 <= s && s <= g.t1 : g.t0 <= s && s < g.t1));
      const j = s === t ? i : segs.findIndex((g) => g.t0 < t && t <= g.t1);
      if (i < 0 || j < i) return null;
      for (let k = i; k <= j; k++) {
        if (!segs[k].editable) return null;
        if (k > i && segs[k].p0 !== segs[k - 1].p0 + (segs[k - 1].t1 - segs[k - 1].t0)) return null; // not adjacent in the document
      }
      const a = segs[i].p0 + (s - segs[i].t0), b = segs[j].p0 + (t - segs[j].t0);
      return text.slice(s, t) === e.original && doc.textBetween(a, b) === e.original ? { from: a, to: b } : null;
    },
  };
}
