// Show an insert button beside an empty paragraph and a drag/menu grip beside an existing block.
import { shortcutLabel } from '../shortcuts';
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import type { Block } from './blocks';
import { BlockDrag, blockDragPreview } from './drag';
import { blockAt, deleteBlock, duplicateBlock, insertEmptyBlock, isItem, isList, moveBlock } from './blocks';
import { Popup, closeOnOutside, el } from '../menus/popup';
import type { PopItem } from '../menus/popup';
import { turnIntoItems } from '../menus/turnInto';
import { blockFragment, copyItems, headingLinkItems } from '../pageActions';
import { blockTag } from '../annotate/blockTag';
import { toggleBookmark } from '../bookmarks/bookmarks';
import { openMermaidViewer, renderedDiagram } from '../preview/mermaidViewer';

const GRACE_MS = 300;
const emptyParagraph = (b: Block) => b.node.type.name === 'paragraph' && !b.node.content.size;
const NO_TURN = new Set(['table', 'horizontalRule', 'rawBlock']);
export const BLOCK_MENU_EVENT = 'md-block-options';

/** A "/" menu or picker is open. Popups are direct children of <body>: no query over the whole document per move. */
const slashPopupOpen = () => Array.prototype.some.call(document.body.children, (c: Element) => c.classList.contains('md-slash'));

/** Block under a viewport y: top-level node, descending into lists down to the innermost item. */
function blockAtY(view: EditorView, y: number): Block | null {
  const rectOf = (pos: number) => (view.nodeDOM(pos) as HTMLElement | null)?.getBoundingClientRect?.();
  // First child whose bottom is at or below y, else the last one. Siblings stack vertically, so bottoms only grow:
  // a binary search reads O(log n) rects instead of one per block above the pointer.
  const pick = (parent: PMNode, base: number): Block | null => {
    const kids: Block[] = [];
    parent.forEach((node, off) => kids.push({ pos: base + off, node }));
    let lo = 0, hi = kids.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = rectOf(kids[mid].pos);
      if (!r) return pickLinear(kids); // a child without a DOM box: no ordering to rely on
      if (r.bottom >= y) { found = mid; hi = mid - 1; } else lo = mid + 1;
    }
    return kids[found] ?? kids[kids.length - 1] ?? null;
  };
  const pickLinear = (kids: Block[]): Block | null => {
    let last: Block | null = null;
    for (const k of kids) {
      const r = rectOf(k.pos);
      if (!r) continue;
      last = k;
      if (r.bottom >= y) return k;
    }
    return last;
  };
  const top = pick(view.state.doc, 0);
  if (!top) return null;
  let b: Block = top;
  // lists → item → nested list → item …
  for (;;) {
    if (isList(b.node)) { const it = pick(b.node, b.pos + 1); if (!it) break; b = it; continue; }
    if (!isItem(b.node)) break;
    let nested: Block | null = null;
    b.node.forEach((child, off) => {
      if (nested || !isList(child)) return;
      const pos = b.pos + 1 + off;
      const r = (view.nodeDOM(pos) as HTMLElement | null)?.getBoundingClientRect();
      if (r && y >= r.top) nested = { pos, node: child };
    });
    if (!nested) break;
    b = nested;
  }
  return b;
}

/** Vertical middle of the block's first line (viewport px). */
function firstLineMid(view: EditorView, b: Block, rect: DOMRect): number {
  let pos = b.pos;
  let node = b.node;
  while (!node.isTextblock && node.firstChild && !node.isAtom && node.type.name !== 'table') { pos += 1; node = node.firstChild; }
  if (node.isTextblock) {
    try {
      const c = view.coordsAtPos(pos + 1);
      if (c.bottom > c.top && c.bottom - c.top < 80) return (c.top + c.bottom) / 2;
    } catch { /* fall through */ }
  }
  return rect.top + Math.min(rect.height, 26) / 2;
}

class HandleView {
  private readonly inlineInsert = document.body.hasAttribute('data-md-inline-insert');
  private root = el('div', 'md-handle');
  private plus = el('button', 'md-hbtn md-plus', '+');
  private grip = el('div', 'md-hbtn md-grip'); // native drag source; CSS restores -webkit-user-drag (all: unset drops it)
  private block: Block | null = null;
  private diagram: Element | null = null;
  private hideTimer?: ReturnType<typeof setTimeout>;
  private menu?: Popup;
  private raf = 0;
  private drag: BlockDrag;
  private tag?: ReturnType<typeof blockTag>;

  constructor(private view: EditorView, private editor: Editor) {
    this.drag = new BlockDrag(view);
    this.plus.type = 'button';
    this.grip.setAttribute('role', 'button');
    this.grip.tabIndex = 0;
    this.plus.title = 'Add a block here';
    this.plus.setAttribute('aria-label', 'Add a block here');
    this.plus.setAttribute('aria-haspopup', 'listbox');
    this.grip.title = 'Drag to move, click for options';
    this.grip.setAttribute('aria-label', 'Block options');
    this.grip.setAttribute('aria-haspopup', 'menu');
    this.grip.draggable = true;
    for (let i = 0; i < 6; i++) this.grip.append(el('span', 'md-dot'));
    if (document.getElementById('editor')?.dataset.mode === 'edit') {
      this.tag = blockTag(editor, b => toggleBookmark(editor, { from: b.pos, to: b.pos, node: true }));
      this.root.append(this.tag.button);
    }
    this.root.append(this.plus, this.grip);
    this.root.hidden = true;
    document.body.append(this.root);
    this.plus.addEventListener('mousedown', (e) => e.preventDefault()); // keep the editor focused
    this.plus.addEventListener('click', () => {
      const b = this.current();
      if (!b) return;
      if (!emptyParagraph(b)) {
        if (this.inlineInsert) this.add(false, b);
        return;
      }
      this.hide();
      this.editor.commands.setTextSelection(b.pos + 1);
      this.editor.commands.keyboardShortcut('Mod-Shift-/');
    });
    this.grip.addEventListener('click', () => this.openMenu());
    this.grip.addEventListener('keydown', (e) => {
      if (e.isComposing || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      e.stopPropagation();
      this.openMenu();
    });
    this.grip.addEventListener('dragstart', (e) => this.dragStart(e));
    this.grip.addEventListener('dragend', () => {
      this.root.classList.remove('dragging');
      this.hide();
      this.drag.end();
    });
    window.addEventListener('mousemove', this.onMove, { passive: true });
    document.addEventListener('mouseleave', this.onLeave);
    window.addEventListener('scroll', this.onScroll, { passive: true });
    this.view.dom.addEventListener('md-diagram-mode', this.onDiagramMode);
    this.view.dom.addEventListener(BLOCK_MENU_EVENT, this.onBlockMenu);
  }

  private onMove = (e: MouseEvent) => {
    if (this.raf) return;
    const { clientX: x, clientY: y, target } = e;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.track(x, y, target as Node); });
  };
  private onLeave = () => this.scheduleHide();
  private onScroll = () => { if (!this.menu && !this.root.classList.contains('dragging') && !this.root.contains(document.activeElement)) this.hide(); };
  private onDiagramMode = () => { if (this.view.dom.querySelector('.md-preview-visual-mode')) this.hide(); };
  private onBlockMenu = (event: Event) => this.openForCaret((event as CustomEvent<DOMRect>).detail);

  private track(x: number, y: number, target: Node) {
    if (this.menu || this.root.classList.contains('dragging') || this.root.contains(document.activeElement)) return;
    if (this.root.contains(target) || this.tag?.contains(target)) { clearTimeout(this.hideTimer); return; }
    if (!this.editor.isEditable || slashPopupOpen()) { this.hide(); return; }
    if (target instanceof Element && target.closest('.md-tbl-ui, .md-tbl-menu, table')) { this.hide(); return; }
    // A visual diagram editor spans the page width: its own toolbar sits where the grip would be.
    if (target instanceof Element && target.closest('.md-preview-visual-mode')) { this.hide(); return; }
    const r = this.view.dom.getBoundingClientRect();
    const diagram = target instanceof Element ? target.closest('.md-mermaid-block') : null;
    if (y < r.top - 4 || y > r.bottom + 4 || (!diagram && (x < r.left - 90 || x > r.right + 24))) { this.scheduleHide(); return; }
    const b = blockAtY(this.view, y);
    if (!b) { this.scheduleHide(); return; }
    if (b.node.type.name === 'table') {
      const box = (this.view.nodeDOM(b.pos) as HTMLElement | null)?.getBoundingClientRect();
      if (!box || x >= box.left - 24 || y < box.top || y > box.bottom) { this.hide(); return; }
    }
    clearTimeout(this.hideTimer);
    // Carry the nested diagram to its enclosing block's gutter grip.
    if (diagram || b.pos !== this.block?.pos) this.diagram = diagram;
    this.show(b);
  }

  private show(b: Block, forMenu = false) {
    const dom = this.view.nodeDOM(b.pos) as HTMLElement | null;
    if (!dom) return;
    this.block = b;
    // all layout reads first, then the style writes, so a move never forces a second layout
    const rect = dom.getBoundingClientRect();
    // list items: left of the bullet/number (the list's padding), not of the text
    const base = isItem(b.node) ? dom.parentElement!.getBoundingClientRect().left : rect.left;
    const mid = firstLineMid(this.view, b, rect);
    this.root.hidden = false;
    const empty = emptyParagraph(b);
    this.plus.hidden = !empty && !this.inlineInsert;
    this.grip.hidden = empty;
    const table = b.node.type.name === 'table';
    const gutter = this.inlineInsert ? 4 : 10;
    const edge = base - (table ? 24 : 0);
    const compact = !!this.tag && edge < (this.inlineInsert ? 84 : 60);
    this.root.classList.toggle('md-handle-compact', compact);
    if (this.tag) this.tag.button.hidden = forMenu;
    const { offsetWidth: width, offsetHeight: height } = this.root;
    const left = edge - width - (compact ? 2 : gutter);
    if (table && left < 2) {
      this.root.hidden = true;
      this.tag?.hide();
      if (!forMenu) this.hide();
      return;
    }
    const top = mid - height / 2;
    this.root.style.left = `${Math.max(2, left) + window.scrollX}px`;
    this.root.style.top = `${top + window.scrollY}px`;
    if (forMenu) this.tag?.hide();
    else this.tag?.place(b, Math.max(2, left), mid);
  }

  private scheduleHide() {
    if (this.menu || this.root.hidden || this.root.classList.contains('dragging') || this.root.contains(document.activeElement)) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => { if (!this.root.contains(document.activeElement)) this.hide(); }, GRACE_MS);
  }

  hide() {
    if (this.menu || this.root.classList.contains('dragging')) return;
    if (this.hideTimer !== undefined) clearTimeout(this.hideTimer);
    this.hideTimer = undefined;
    if (this.root.hidden && !this.block && !this.diagram) return;
    this.root.hidden = true;
    this.tag?.hide();
    this.block = null;
    this.diagram = null;
  }

  /** Re-resolve the block (the doc may have changed since hover). */
  private current(): Block | null {
    const b = this.block;
    if (!b) return null;
    const doc = this.view.state.doc;
    return b.pos < doc.content.size && doc.nodeAt(b.pos) === b.node ? b : null;
  }

  private add(before: boolean, b = this.current()) {
    if (!b) return;
    this.view.focus();
    insertEmptyBlock(this.editor, b, before);
    this.hide();
    this.editor.commands.keyboardShortcut('Mod-Shift-/');
  }

  private selectBlock(b: Block) {
    this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, b.pos)));
  }

  private dragStart(e: DragEvent) {
    const b = this.current();
    if (!b || !this.drag.start(e, b)) { e.preventDefault(); return; }
    clearTimeout(this.hideTimer);
    this.root.classList.add('dragging');
  }

  openForCaret(anchor?: DOMRect) {
    const { $from } = this.view.state.selection;
    const b = blockAt($from);
    if (!this.editor.isEditable || !b || slashPopupOpen()) return false;
    const code = $from.parent.type.name === 'codeBlock' ? this.view.nodeDOM($from.before()) : null;
    this.diagram = code instanceof Element ? code : null;
    this.show(b, true);
    const target = this.root.hidden ? this.view.nodeDOM(b.pos) as HTMLElement | null : this.grip.hidden ? this.plus : this.grip;
    return this.openMenu(true, anchor ?? target?.getBoundingClientRect());
  }

  private openMenu(keyboard = false, anchor = this.grip.getBoundingClientRect()) {
    const b = this.current();
    if (!b) return false;
    const { doc, selection } = this.view.state;
    if (!keyboard) this.selectBlock(b);
    const ed = this.editor;
    const close = () => this.menu?.close();
    const closeAndFocus = () => { close(); this.view.focus(); };
    // The document can change while the menu is open (e.g. edits in the source editor beside):
    // act only if the block is still exactly where it was.
    const act = (f: () => void) => () => {
      close();
      if (ed.state.doc.nodeAt(b.pos) !== b.node) return;
      f();
      ed.commands.focus();
    };
    const items: PopItem[] = [];
    const S = 'Actions';
    const blockDom = this.view.nodeDOM(b.pos);
    const diagram = this.diagram && blockDom?.contains(this.diagram) ? this.diagram : blockDom;
    const hasDiagram = !!renderedDiagram(diagram);
    if (hasDiagram) {
      items.push({ section: S, title: 'Expand diagram', icon: '⤢', run: () => {
        close();
        const svg = diagram?.isConnected && renderedDiagram(diagram);
        if (svg && ed.state.doc.nodeAt(b.pos) === b.node) {
          if (!keyboard && ed.state.doc === doc) this.view.dispatch(this.view.state.tr.setSelection(selection));
          openMermaidViewer(svg, () => this.view.focus());
        } else this.view.focus();
      } });
    }
    items.push(
      { section: S, title: 'Insert block above', icon: '+', run: act(() => this.add(true, b)) },
      { section: S, title: 'Insert block below', icon: '+', run: act(() => this.add(false, b)) },
      { section: S, title: 'Duplicate', icon: '⧉', hint: shortcutLabel('Mod+D'), run: act(() => duplicateBlock(ed, b)) },
      { section: S, title: 'Move up', icon: '↑', hint: shortcutLabel('moveBlockUp'), run: act(() => moveBlock(ed, -1, b)) },
      { section: S, title: 'Move down', icon: '↓', hint: shortcutLabel('moveBlockDown'), run: act(() => moveBlock(ed, 1, b)) },
      { section: S, title: 'Delete', icon: '⌫', hint: 'Del', tone: 'caution', run: act(() => deleteBlock(ed, b)) },
    );
    const frag = () => blockFragment(ed.state.doc.nodeAt(b.pos) ?? b.node);
    items.push(
      ...copyItems(ed, frag, 'Copy', closeAndFocus),
      ...headingLinkItems(ed, b.node.type.name === 'heading' ? b.pos : undefined, 'Copy', closeAndFocus),
    );
    // Turn into is the longest group: last, so the common actions and Copy stay above the fold
    if (!NO_TURN.has(b.node.type.name)) {
      // run turn-into on a caret inside the block, not on the node selection
      for (const it of turnIntoItems(ed)) items.push({ ...it, section: 'Turn into', run: act(() => { ed.commands.setTextSelection(b.pos + (isItem(b.node) ? 2 : 1)); it.run(); }) });
    }
    const m = new Popup('md-block-menu', 'menu', 'Block options', {
      onClose: (reason) => {
        if (!keyboard && (reason === 'escape' || reason === 'tab') && this.view.state.doc === doc) {
          this.view.dispatch(this.view.state.tr.setSelection(selection));
        }
        window.removeEventListener('blur', close);
        this.menu = undefined;
        this.grip.setAttribute('aria-expanded', 'false');
        this.hide();
      },
    });
    this.menu = m;
    m.setItems(items);
    if (hasDiagram) m.select(0); // Make the primary diagram action the default.
    closeOnOutside(m, this.grip);
    window.addEventListener('blur', close, { once: true }); // focus left the webview (e.g. the source editor)
    m.place(anchor);
    this.grip.setAttribute('aria-expanded', 'true');
    m.focus(this.view.dom);
    return true;
  }

  update(view: EditorView, previous: EditorView['state']) {
    this.view = view;
    if (!this.editor.isEditable || previous.doc !== view.state.doc) {
      if (this.root.classList.contains('dragging')) {
        this.root.classList.remove('dragging');
        this.drag.end();
      }
      this.menu?.close();
      this.hide();
    }
  }

  destroy() {
    this.drag.destroy();
    this.tag?.destroy();
    this.menu?.close();
    window.removeEventListener('mousemove', this.onMove);
    document.removeEventListener('mouseleave', this.onLeave);
    window.removeEventListener('scroll', this.onScroll);
    this.view.dom.removeEventListener('md-diagram-mode', this.onDiagramMode);
    this.view.dom.removeEventListener(BLOCK_MENU_EVENT, this.onBlockMenu);
    cancelAnimationFrame(this.raf);
    this.root.remove();
  }
}

/** Editor-only: registered in main.ts. */
export const BlockHandle = Extension.create({
  name: 'blockHandle',
  priority: 90, // table and image tools get first chance at contextual shortcuts
  addProseMirrorPlugins() {
    const editor = this.editor;
    let hv: HandleView | undefined;
    return [
      blockDragPreview(),
      new Plugin({
        key: new PluginKey('blockHandle'),
        view: (view) => (hv = new HandleView(view, editor)),
        props: {
          handleKeyDown: (_view, event) => {
            if (!event.isComposing && (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) {
              return hv?.openForCaret() ?? false;
            }
            hv?.hide();
            return false;
          },
        },
      }),
    ];
  },
});
