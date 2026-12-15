// Occupy the hover slot with a bookmark button or the block's existing annotation glyph.
import type { Editor } from '@tiptap/core';
import type { Block } from '../blocks/blocks';
import { I } from '../menus/icons';
import { el } from '../menus/popup';

const glyphs = new WeakMap<Editor, ReadonlyMap<number, HTMLButtonElement>>();
const GLYPHS_CHANGED = 'md-annotation-glyphs';

export function setBlockGlyphs(editor: Editor, next: ReadonlyMap<number, HTMLButtonElement>) {
  glyphs.set(editor, next);
  editor.view.dom.dispatchEvent(new Event(GLYPHS_CHANGED));
}

export function blockTag(editor: Editor, toggle: (block: Block) => void) {
  const button = el('button', 'md-block-tag');
  button.type = 'button';
  button.title = 'Bookmark block (Enter or Space when focused)';
  button.setAttribute('aria-label', 'Bookmark block');
  button.append(I.bookmark());
  let slot: { block: Block; x: number; y: number } | undefined;
  let docked: HTMLButtonElement | undefined;

  function undock() {
    docked?.classList.remove('md-glyph-docked');
    docked?.style.removeProperty('--md-glyph-x');
    docked?.style.removeProperty('--md-glyph-y');
    docked = undefined;
  }

  function refresh() {
    const glyph = slot && glyphs.get(editor)?.get(slot.block.pos);
    if (glyph !== docked) undock();
    button.classList.toggle('md-tag-occupied', Boolean(glyph));
    if (slot && glyph) {
      docked = glyph;
      glyph.style.setProperty('--md-glyph-x', `${slot.x}px`);
      glyph.style.setProperty('--md-glyph-y', `${slot.y}px`);
      glyph.classList.add('md-glyph-docked');
    }
  }

  button.addEventListener('mousedown', event => { if (event.button === 0) event.preventDefault(); });
  button.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  button.addEventListener('click', () => {
    const block = slot?.block;
    if (block && editor.state.doc.nodeAt(block.pos) === block.node) {
      editor.view.focus();
      toggle(block);
    }
  });
  const { dom } = editor.view;
  dom.addEventListener(GLYPHS_CHANGED, refresh);

  return {
    button,
    place(block: Block, x: number, y: number) {
      slot = { block, x, y };
      refresh();
    },
    contains(target: Node) { return docked?.contains(target) ?? false; },
    hide() {
      slot = undefined;
      undock();
    },
    destroy() {
      dom.removeEventListener(GLYPHS_CHANGED, refresh);
      undock();
    },
  };
}
