// Image resize: the pointer drag on the right-edge handle, and the document change it commits
// (a markdown image becomes `<img … width="N">`, the GitHub form; raw `<img>` gets its width rewritten in place).
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { buildImgHtml, htmlBlockHazard, resizeImgHtml } from './imgTag';
import { setHtml, targetOf } from './targets';

export const RESIZE_HAZARD = 'Resize needs the image on its own line: add text before it, or press Enter after it.';

/**
 * The mutation for resizing the image at `pos` to `width` CSS px: null when there is no image there,
 * 'hazard' when the `<img>` would start an HTML block swallowing the lines after it.
 */
export function resizeChange(state: EditorState, pos: number, width: number): ((tr: Transaction) => number) | 'hazard' | null {
  const t = targetOf(state.doc.nodeAt(pos), pos);
  if (!t) return null;
  const w = Math.max(16, Math.round(width));
  if (t.kind === 'md') {
    // `<img>` opening a line with more lines after it would start an HTML block and turn them into raw HTML
    const $p = state.doc.resolve(pos);
    const parent = $p.parent;
    const kids: { type: string; text?: string }[] = [];
    parent.forEach((k) => kids.push({ type: k.type.name, text: k.text }));
    const container = $p.depth >= 2; // inside a list item, quote or cell
    const hasNext = container && $p.index($p.depth - 1) < $p.node($p.depth - 1).childCount - 1;
    if (htmlBlockHazard(kids, $p.index(), container, hasNext)) return 'hazard';
  }
  return (tr) => {
    if (t.kind !== 'md') { setHtml(tr, t, resizeImgHtml(t.html!, w)); return t.pos; }
    const link = t.node.marks.find((m) => m.type.name === 'link');
    const html = buildImgHtml({ src: t.src, alt: t.alt, title: t.title, width: w, link: link?.attrs.href ?? null });
    tr.replaceWith(t.pos, t.pos + t.node.nodeSize, tr.doc.type.schema.nodes.rawInline.create({ html }));
    return t.pos;
  };
}

/** Drag the resize handle: live width on `img` while moving; `done(width, startWidth)` on release. */
export function dragResize(e: PointerEvent, parts: { img: HTMLImageElement; box: HTMLElement; handle: HTMLElement; maxW: number }, moved: () => void, done: (w: number, startW: number) => void) {
  const { img, box, handle, maxW } = parts;
  const startX = e.clientX;
  const startW = img.getBoundingClientRect().width;
  let w = startW;
  handle.setPointerCapture(e.pointerId);
  box.classList.add('md-img-resizing');
  const move = (ev: PointerEvent) => {
    w = Math.min(maxW, Math.max(16, startW + ev.clientX - startX));
    img.style.width = `${Math.round(w)}px`;
    moved();
  };
  const finish = (event: PointerEvent) => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', finish);
    handle.removeEventListener('lostpointercapture', finish);
    box.classList.remove('md-img-resizing');
    if (event.type === 'pointerup') done(w, startW);
    else { img.style.width = previousWidth; moved(); }
  };
  const previousWidth = img.style.width;
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', finish);
  handle.addEventListener('lostpointercapture', finish);
}
