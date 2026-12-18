// Review-only DOM widgets. Parsed old blocks never become editor document content.
import { DOMSerializer, type Mark, type Node as PMNode, type Schema } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { Decoration } from '@tiptap/pm/view';
import { setRefDefs } from '../markdown/nodes/links';
import { parse } from '../markdown/markdown';
import { el } from '../menus/popup';
import type { Change } from './types';

// A native click inside contenteditable=false otherwise leaves the DOM selection
// in a widget that ProseMirror deliberately ignores. Resolve the live mapped
// anchor instead of letting the browser place a caret in historical content.
export function historyWidget(pos: number, create: () => HTMLElement, side = -1, marks?: readonly Mark[]): Decoration {
  return Decoration.widget(pos, (view, getPos) => {
    const root = create();
    root.classList.add('md-change-history');
    root.setAttribute('contenteditable', 'false');
    const focusAnchor = () => {
      if (!view.editable) return;
      const at = getPos();
      if (at === undefined) return;
      const anchor = view.state.doc.resolve(at);
      const next = TextSelection.findFrom(anchor, 1, true);
      const previous = TextSelection.findFrom(anchor, -1, true);
      const caret = !next || previous && at - previous.from < next.from - at ? previous : next;
      if (caret) view.dispatch(view.state.tr.setSelection(caret));
      view.focus();
    };
    root.addEventListener('mousedown', event => {
      if (event.button !== 0 || !view.editable) return;
      event.preventDefault();
      focusAnchor();
    });
    // Serialized old blocks may contain links or form controls, none interactive.
    root.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
    });
    return root;
  }, { side, ignoreSelection: true, stopEvent: () => true, ...(marks ? { marks } : {}) });
}

export function removedWord(text: string, code = false, id?: number): HTMLElement {
  const [, lead, core, trail] = code ? ['', '', text.replace(/\n$/, ''), ''] : /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  const span = el('span', code ? 'md-change-removed md-change-code-removed' : 'md-change-removed', core || text);
  span.contentEditable = 'false';
  if (id !== undefined) span.dataset.changeId = String(id);
  if (!core || (!lead && !trail)) return span;
  // Edge spaces keep the old spacing but stay outside the strike and fill.
  const word = el('span', 'md-change-removed-word');
  word.append(lead, span, trail);
  return word;
}

export function removedBlock(schema: Schema, change: Change, currentBody: string): HTMLElement {
  const root = el('div', 'md-change-block md-change-deletion');
  root.dataset.kind = 'removed';
  root.dataset.changeId = String(change.id);
  root.contentEditable = 'false';
  try {
    const nodes = change.removedNodes?.map(node => schema.nodeFromJSON(node));
    const serializer = DOMSerializer.fromSchema(schema);
    if (nodes) for (const node of nodes) {
      const rendered = serializer.serializeNode(node);
      if (node.type.name === 'tableRow') {
        const table = el('table', '');
        const body = el('tbody', '');
        body.append(rendered); table.append(body); root.append(table);
      } else if (node.type.name.endsWith('Item')) {
        const list = el('ul', '');
        list.append(rendered); root.append(list);
      } else root.append(rendered);
    }
    else root.append(serializer.serializeFragment(schema.nodeFromJSON(parse(change.removedMarkdown ?? '')).content));
  } catch {
    root.textContent = change.removedMarkdown ?? '';
  } finally { setRefDefs(currentBody); }
  for (const control of root.querySelectorAll<HTMLElement>('a, button, input, select, textarea, [tabindex]'))
    control.tabIndex = -1;
  return root;
}

export function movedGhost(parent: PMNode): HTMLElement {
  const root = el(parent.type.name.endsWith('List') ? 'li' : 'span', 'md-change-ghost', '↕');
  root.contentEditable = 'false';
  root.setAttribute('aria-label', 'Moved from here');
  return root;
}

// Widgets at list/row boundaries need valid children of those containers.
export function inContainer(root: HTMLElement, parent: PMNode): HTMLElement {
  if (parent.type.name.endsWith('List')) {
    const item = el('li', 'md-change-container');
    item.append(root);
    return item;
  }
  if (parent.type.name === 'table') {
    const row = el('tr', 'md-change-container');
    const cell = el('td', '');
    cell.colSpan = parent.firstChild?.childCount ?? 1;
    cell.append(root);
    row.append(cell);
    return row;
  }
  return root;
}

export function codeInsertMark(): HTMLElement {
  const marker = el('span', 'md-change-code-plus', '+ ');
  marker.contentEditable = 'false';
  marker.setAttribute('aria-hidden', 'true');
  return marker;
}

export function removedImage(schema: Schema, change: Change): HTMLElement {
  const root = el('span', 'md-change-image-pair');
  root.contentEditable = 'false';
  const previous = el('span', 'md-change-removed md-change-image-old');
  const old = change.removedNodes?.[0];
  if (old) previous.append(DOMSerializer.fromSchema(schema).serializeNode(schema.nodeFromJSON(old)));
  previous.append(el('span', '', change.previousValue ?? ''));
  root.append(previous, el('span', 'md-change-image-arrow', ' → '));
  return root;
}
