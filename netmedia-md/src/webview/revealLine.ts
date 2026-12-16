// Jump to one Markdown source line (a file:line link from a chat or another extension): find the innermost visual block that
// holds it (list item, table row, heading, code line), centre it, put the caret there and flash it. Never edits the document.
import type { Editor } from '@tiptap/core';
import type { BlameBlock } from './changes/blameBlocks';
import { caretTarget, copySourceMapping, sourceBlocks, type Projection } from './changes/selectionRange';

const SETTLE_MS = 2000;
const FLASH_MS = 1600;

/** Source row of the visual caret, with a block fallback for syntax without a text span. */
export function sourceLineAtCaret(editor: Editor, projection: Projection): number | undefined {
  const { doc, selection } = editor.state;
  const { head, $head } = selection;
  const dom = editor.view.domAtPos(head).node;
  const bounds = (dom instanceof Element ? dom : dom.parentElement)?.getBoundingClientRect();
  if (bounds && (bounds.bottom <= 0 || bounds.top >= window.innerHeight)) return;
  const mapping = copySourceMapping(doc, projection.source, projection);
  const start = head < $head.end() ? head : head - 1;
  const range = $head.parent.isTextblock && start >= $head.start() ? mapping.text(start, start + 1) : undefined;
  const line = range ? mapping.line(range.from) :
    caretTarget(doc, selection, sourceBlocks(editor, projection.source, projection), projection)?.lines.from;
  return line === undefined ? undefined : line - 1;
}

/** Innermost block on the 1-based `line`; for a blank line, the last block that starts before it. */
export function blockOnLine(blocks: BlameBlock[], line: number): BlameBlock | undefined {
  let best: BlameBlock | undefined;
  for (const block of blocks) {
    if (block.lines.from > line) continue;
    const holds = line <= block.lines.to, held = !!best && line <= best.lines.to;
    if (!best || (holds && !held) ||
        (holds === held && (block.lines.from > best.lines.from || (block.lines.from === best.lines.from && block.from > best.from)))) best = block;
  }
  return best;
}

/** Caret position for the line: inside a code block the exact line, elsewhere the start of the block's text. */
export function lineAnchor(editor: Editor, block: BlameBlock, line: number): number {
  const parent = editor.state.doc.resolve(block.anchor).parent;
  if (!parent.type.spec.code) return block.anchor;
  const rows = parent.textContent.split('\n');
  // The opening fence is the block's first source line; raw blocks have none.
  const row = Math.max(0, Math.min(rows.length - 1, line - block.lines.from - (parent.type.name === 'codeBlock' ? 1 : 0)));
  return block.anchor + rows.slice(0, row).reduce((sum, text) => sum + text.length + 1, 0);
}

let stop: (() => void) | undefined;

/** `line` is 0-based, as in VS Code. Returns false when no block holds it (frontmatter or an empty document). */
export function revealExactLine(editor: Editor, source: string, projection: Projection, line: number): boolean {
  stop?.();
  const block = blockOnLine(sourceBlocks(editor, source, projection), line + 1);
  if (!block) return false;
  const at = lineAnchor(editor, block, line + 1);
  editor.commands.setTextSelection(at);
  const { view } = editor;
  const node = view.nodeDOM(block.from);
  const target = node instanceof HTMLElement ? node : undefined;
  const centre = () => {
    const hidden = target?.querySelector('.md-preview-surface'); // a diagram hides the code the caret is in
    const rect = hidden && target ? target.getBoundingClientRect() : view.coordsAtPos(at);
    window.scrollBy({ top: (rect.top + rect.bottom) / 2 - window.innerHeight / 2, behavior: 'instant' });
  };
  centre();
  target?.animate?.([{ backgroundColor: 'color-mix(in srgb, var(--vscode-focusBorder, var(--accent)) 30%, transparent)' }, {}],
    { duration: FLASH_MS, easing: 'ease-out' });
  // Diagrams and images above may still get their height. Keep the line centred until the reader takes over.
  const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!editor.isDestroyed) centre(); }) : undefined;
  const events = ['wheel', 'pointerdown', 'keydown'] as const;
  const done = () => {
    clearTimeout(timer);
    watch?.disconnect();
    for (const name of events) window.removeEventListener(name, done, true);
    stop = undefined;
  };
  const timer = setTimeout(done, SETTLE_MS);
  watch?.observe(view.dom);
  for (const name of events) window.addEventListener(name, done, { capture: true, passive: true });
  stop = done;
  return true;
}
