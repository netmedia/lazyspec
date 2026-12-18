// A grip drag targets whole blocks or list items. Temporary spacing never changes the document layout or drop positions.
import { isMac } from '../shortcuts';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Fragment } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection, Plugin, PluginKey, type Selection } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { isItem, isList, type Block } from './blocks';

type Point = { x: number; y: number };
type Hit = { pos: number; node: PMNode; box: DOMRect };
type Slot = { pos: number; before: Hit | null; after: Hit | null };
const EDGE = 20;
const SHIFT = 6;
const preview = new PluginKey<DecorationSet>('blockDropPreview');

export function blockDragPreview() {
  return new Plugin({
    key: preview,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, previous) => tr.getMeta(preview) ?? (tr.docChanged ? DecorationSet.empty : previous),
    },
    props: { decorations: state => preview.getState(state) },
  });
}

function unshiftedBox(dom: HTMLElement, root: HTMLElement) {
  const r = dom.getBoundingClientRect();
  let shift = 0;
  for (let el: HTMLElement | null = dom; el && el !== root; el = el.parentElement) {
    const direction = el.dataset.mdDropOffset;
    if (direction === 'before') shift -= SHIFT;
    if (direction === 'after') shift += SHIFT;
  }
  return shift ? new DOMRect(r.x, r.y - shift, r.width, r.height) : r;
}

function slotAt(view: EditorView, parent: PMNode, base: number, { x, y }: Point, source: Block): Slot | null {
  const blocks: Block[] = [];
  parent.forEach((node, offset) => blocks.push({ node, pos: base + offset }));
  const hit = (index: number): Hit | null => {
    const block = blocks[index];
    if (!block) return null;
    const dom = view.nodeDOM(block.pos);
    return dom instanceof HTMLElement ? { ...block, box: unshiftedBox(dom, view.dom) } : null;
  };
  let index = 0, right = blocks.length - 1;
  while (index < right) {
    const mid = (index + right) >>> 1;
    const possible = hit(mid);
    if (possible && y <= possible.box.bottom) right = mid;
    else index = mid + 1;
  }
  const item = hit(index);

  if (!item) return null;
  const inItemBand = y >= item.box.top - EDGE && y <= item.box.bottom + EDGE;
  if (isItem(source.node) && inItemBand) {
    if (isList(item.node)) {
      if (item.node.firstChild?.type === source.node.type) return slotAt(view, item.node, item.pos + 1, { x, y }, source);
      if (y > item.box.top + 8 && y < item.box.bottom - 8) return null;
    }
    if (isItem(item.node) && item.pos !== source.pos) {
      let nested: Slot | null = null;
      item.node.forEach((child, offset) => {
        if (nested || !isList(child) || child.firstChild?.type !== source.node.type) return;
        const pos = item.pos + 1 + offset;
        const dom = view.nodeDOM(pos);
        const b = dom instanceof HTMLElement ? unshiftedBox(dom, view.dom) : null;
        if (b && x >= b.left && y >= b.top - 3 && y <= b.bottom + 3) nested = slotAt(view, child, pos + 1, { x, y }, source);
      });
      if (nested) return nested;
    }
  }
  const slot = y < (item.box.top + item.box.bottom) / 2
    ? { pos: item.pos, before: hit(index - 1), after: item }
    : { pos: item.pos + item.node.nodeSize, before: item, after: hit(index + 1) };
  if (base === 0 && isItem(source.node)) {
    // Adjacent lists of the same type can merge when Markdown is reopened. Use their edge directly.
    const listType = view.state.doc.resolve(source.pos).parent.type;
    if (slot.before?.node.type === listType) {
      return slotAt(view, slot.before.node, slot.before.pos + 1, { x, y: slot.before.box.bottom }, source);
    }
    if (slot.after?.node.type === listType) {
      return slotAt(view, slot.after.node, slot.after.pos + 1, { x, y: slot.after.box.top }, source);
    }
  }
  return slot;
}

/** One source, one structural insertion. Removing the only item also removes its now-empty list. */
export function blockDropPlan(doc: PMNode, source: Block, to: number, copy: boolean) {
  const end = source.pos + source.node.nodeSize;
  if (to > source.pos && to < end || (!copy && (to === source.pos || to === end))) return null;
  const $source = doc.resolve(source.pos);
  const $to = doc.resolve(to);
  let node = source.node;
  const wrap = isItem(node) && $to.depth === 0;
  if (wrap) {
    if (!isList($source.parent)) return null;
    node = $source.parent.type.create($source.parent.attrs, node);
  }
  if (!$to.parent.canReplace($to.index(), $to.index(), Fragment.from(node))) return null;
  const removeList = isItem(source.node) && isList($source.parent) && $source.parent.childCount === 1;
  const from = removeList ? $source.before() : source.pos;
  const until = removeList ? $source.after() : end;
  if (!copy && removeList && to >= from && to <= until) return null;
  return { node, from, until, itemOffset: wrap ? 1 : 0 };
}

const copyKey = (e: DragEvent) => isMac() ? e.altKey : e.ctrlKey;

export class BlockDrag {
  private marker = document.createElement('div');
  private drag?: { source: Block; doc: PMNode; selection: Selection };
  private shown?: { before?: number; after?: number };
  private frame = 0;
  private pointer?: Point;
  private copy = false;

  constructor(private view: EditorView) {
    this.marker.className = 'md-block-drop-slot';
    this.marker.hidden = true;
    this.marker.setAttribute('aria-hidden', 'true');
    document.body.append(this.marker);
    document.addEventListener('dragover', this.over, true);
    document.addEventListener('drop', this.drop, true);
    document.addEventListener('dragleave', this.leave, true);
    window.addEventListener('scroll', this.schedule, { passive: true });
  }

  start(e: DragEvent, source: Block): boolean {
    if (!e.dataTransfer) return false;
    this.clear();
    const { state } = this.view;
    this.drag = { source, doc: state.doc, selection: state.selection };
    const selected = NodeSelection.create(state.doc, source.pos);
    const { dom, text } = this.view.serializeForClipboard(selected.content());
    e.dataTransfer.clearData();
    e.dataTransfer.setData('text/html', dom.innerHTML);
    e.dataTransfer.setData('text/plain', text);
    e.dataTransfer.effectAllowed = 'copyMove';
    const image = this.view.nodeDOM(source.pos);
    if (image instanceof HTMLElement) e.dataTransfer.setDragImage(image, 0, 0);
    this.view.dispatch(state.tr.setSelection(selected).setMeta('addToHistory', false));
    return true;
  }

  private resetMarker() {
    this.marker.hidden = true;
    this.shown = undefined;
    if (preview.getState(this.view.state)?.find().length) this.decorate(DecorationSet.empty);
  }

  private decorate(decorations: DecorationSet) {
    this.view.dispatch(this.view.state.tr.setMeta(preview, decorations).setMeta('addToHistory', false));
  }

  private paint(slot: Slot | null) {
    if (!slot) { this.resetMarker(); return; }
    const anchor = slot.after ?? slot.before!;
    const r = this.view.dom.getBoundingClientRect();
    const before = slot.before?.box.bottom;
    const after = slot.after?.box.top;
    const y = before === undefined ? after! : after === undefined ? before : (before + after) / 2;
    this.marker.style.left = `${Math.max(6, Math.min(anchor.box.left, r.right - 32))}px`;
    this.marker.style.right = `${Math.max(6, document.documentElement.clientWidth - r.right)}px`;
    this.marker.style.top = `${y}px`;
    this.marker.hidden = false;
    if (!this.shown || this.shown.before !== slot.before?.pos || this.shown.after !== slot.after?.pos) {
      const decorations: Decoration[] = [];
      for (const direction of ['before', 'after'] as const) {
        const h = slot[direction];
        if (h) decorations.push(Decoration.node(h.pos, h.pos + h.node.nodeSize, { 'data-md-drop-offset': direction }));
      }
      this.shown = { before: slot.before?.pos, after: slot.after?.pos };
      this.decorate(DecorationSet.create(this.view.state.doc, decorations));
    }
  }

  private target(point: Point, copy: boolean) {
    const drag = this.drag;
    if (!drag || !this.view.editable || drag.doc !== this.view.state.doc) return null;
    const r = this.view.dom.getBoundingClientRect();
    if (point.x < r.left - 70 || point.x > r.right + 24 || point.y < r.top - EDGE || point.y > r.bottom + EDGE) return null;
    const slot = slotAt(this.view, drag.doc, 0, point, drag.source);
    if (!slot) return null;
    const plan = blockDropPlan(drag.doc, drag.source, slot.pos, copy);
    return plan && { slot, plan };
  }

  private schedule = () => {
    if (!this.pointer || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const p = this.pointer;
      if (!p) return;
      const target = this.target(p, this.copy);
      this.paint(target?.slot ?? null);
      this.scrollAtEdge(p);
    });
  };

  private scrollAtEdge(p: Point) {
    const dim = document.documentElement.clientHeight;
    const r = this.view.dom.getBoundingClientRect();
    if (p.x < r.left - 70 || p.x > r.right + 24) return;
    if (p.y < EDGE && r.top < 0) window.scrollBy(0, -14);
    else if (p.y > dim - EDGE && r.bottom > dim) window.scrollBy(0, 14);
  }

  private over = (e: DragEvent) => {
    if (!this.drag) return;
    e.preventDefault();
    e.stopPropagation();
    this.pointer = { x: e.clientX, y: e.clientY };
    this.copy = copyKey(e);
    const target = this.target(this.pointer, this.copy);
    this.paint(target?.slot ?? null);
    if (e.dataTransfer) e.dataTransfer.dropEffect = target ? (this.copy ? 'copy' : 'move') : 'none';
    this.scrollAtEdge(this.pointer);
  };

  private leave = (e: DragEvent) => {
    if (!this.drag || e.relatedTarget) return;
    if (e.clientX > 0 && e.clientY > 0 && e.clientX < innerWidth && e.clientY < innerHeight && e.target !== document.documentElement) return;
    this.pointer = undefined;
    this.resetMarker();
  };

  private drop = (e: DragEvent) => {
    const drag = this.drag;
    if (!drag) return;
    e.preventDefault();
    e.stopPropagation();
    const copy = copyKey(e);
    const target = this.target({ x: e.clientX, y: e.clientY }, copy);
    if (!target) { this.end(); return; }
    const { slot, plan } = target;
    this.clear();
    const tr = this.view.state.tr;
    if (!copy) tr.delete(plan.from, plan.until);
    const pos = tr.mapping.map(slot.pos);
    tr.insert(pos, plan.node);
    tr.setSelection(NodeSelection.create(tr.doc, pos + plan.itemOffset));
    this.view.dispatch(closeHistory(tr));
    this.view.focus();
  };

  private clear() {
    this.drag = undefined;
    this.pointer = undefined;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.resetMarker();
  }

  end() {
    const drag = this.drag;
    this.clear();
    const { state } = this.view;
    if (drag && drag.doc === state.doc && state.selection.from === drag.source.pos && state.selection instanceof NodeSelection) {
      this.view.dispatch(state.tr.setSelection(drag.selection).setMeta('addToHistory', false));
    }
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.marker.remove();
    document.removeEventListener('dragover', this.over, true);
    document.removeEventListener('drop', this.drop, true);
    document.removeEventListener('dragleave', this.leave, true);
    window.removeEventListener('scroll', this.schedule);
  }
}
