// Current-change card, author lookup, and explicit undoable restore operation.
import type { Editor } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { ReplaceStep } from '@tiptap/pm/transform';
import type { LineAuthor } from '../../protocol';
import { post } from '../bridge';
import { setRefDefs } from '../markdown/nodes/links';
import { parse } from '../markdown/markdown';
import { el, svg } from '../menus/popup';
import type { Change } from './types';

export type ChangeAuthors = { added: LineAuthor[]; removed: LineAuthor[] };

export function authorFor(change: Change, authors?: ChangeAuthors): LineAuthor | undefined {
  const removed = change.kind === 'removed';
  const lines = removed ? change.baseLines ?? change.lines : change.lines;
  return (removed ? authors?.removed : authors?.added)?.find(a => a.line >= lines.from && a.line <= lines.to);
}

export const kindLabel = (change: Change) => change.kind[0].toUpperCase() + change.kind.slice(1);
export function description(change: Change): string {
  if (change.detail === 'link') return 'Link destination';
  if (change.detail === 'image') return 'Image source';
  return change.blockCount ? `${change.blockCount} blocks` : change.note ?? (change.detail === 'text' || change.detail === 'block' || !change.detail ? '1 paragraph' : change.detail);
}

export function authorLabel(author?: LineAuthor): string {
  return author?.commit ? author.author + ' · ' + author.commit.slice(0, 7) : author ? 'Not committed yet · you' : 'Author unavailable';
}

/** Build an exact replacement, never let fitting silently drop or relocate old content. */
function restoreTransaction(editor: Editor, change: Change, currentBody: string) {
  if (change.detail === 'property' || change.from < 0 || change.from > change.to || change.to > editor.state.doc.content.size) return;
  const tr = editor.state.tr;
  let { from, to } = change;
  const doc = tr.doc;
  if (change.detail === 'link' || change.detail === 'image') {
    const at = doc.resolve(from);
    if (!at.depth) return;
    from = at.before(at.depth);
    to = at.after(at.depth);
  }
  let content = Fragment.empty;
  if (change.kind !== 'added') {
    if (change.removedMarkdown === undefined) return;
    try {
      content = change.removedNodes && change.detail !== 'image'
        ? Fragment.fromArray(change.removedNodes.map(node => editor.schema.nodeFromJSON(node)))
        : editor.schema.nodeFromJSON(parse(change.removedMarkdown)).content;
      const parent = doc.resolve(from).parent;
      // The diff represents list items as single-item lists in markdown.
      if (parent.type.name.endsWith('List') && content.firstChild?.type === parent.type)
        content = content.firstChild.content;
      // A cell/row's flattened text cannot reliably reconstruct its structure.
      if ((parent.type.name === 'table' || parent.type.name === 'tableRow') && change.kind === 'removed') return;
      if (parent.isTextblock && content.childCount === 1 && content.firstChild?.isTextblock)
        content = content.firstChild.content;
    } catch { return; } finally { setRefDefs(currentBody); }
  }
  if (change.kind === 'moved' && change.movedFrom !== undefined) {
    const original = doc.slice(from, to).content;
    if (tr.maybeStep(new ReplaceStep(from, to, Slice.empty)).failed) return;
    const anchor = tr.mapping.map(change.movedFrom);
    if (tr.maybeStep(new ReplaceStep(anchor, anchor, new Slice(original, 0, 0))).failed) return;
  } else if (tr.maybeStep(new ReplaceStep(from, to, new Slice(content, 0, 0))).failed) {
    // Removing the very last top-level paragraph must leave the schema's required empty block.
    if (change.kind !== 'added' || from !== 0 || to !== doc.content.size) return;
    const empty = editor.schema.topNodeType.createAndFill();
    if (!empty || tr.maybeStep(new ReplaceStep(from, to, new Slice(empty.content, 0, 0))).failed) return;
  }
  return tr.docChanged ? tr : undefined;
}

export function restoreChange(editor: Editor, change: Change, currentBody = ''): boolean {
  const tr = restoreTransaction(editor, change, currentBody);
  if (!tr) return false;
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

export function closeButton(close: () => void): HTMLButtonElement {
  const button = el('button', 'md-change-close', '×');
  button.type = 'button';
  button.setAttribute('aria-label', 'Close');
  button.addEventListener('click', close);
  return button;
}

export function mountChangeCard(editor: Editor | undefined, change: Change, index: number, total: number, author: LineAuthor | undefined, source: string, close: () => void, currentBody: string): HTMLElement {
  const card = el('div', 'md-pop md-change-card');
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'Current change');
  const head = el('div', 'md-change-head');
  head.append(el('strong', '', `Change ${index + 1} of ${total} · ${kindLabel(change)}`));
  card.append(head);
  const identity = el('div', 'md-change-author');
  const name = author?.commit ? author.author : author ? 'you' : 'Unknown';
  identity.append(el('span', 'md-change-avatar', name.split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase()));
  const details = el('div', '');
  details.append(el('div', '', authorLabel(author)));
  if (author?.commit) details.append(el('div', 'md-change-description', [author.date.slice(0, 10), author.summary].filter(Boolean).join(' · ')));
  identity.append(details);
  if (change.previousValue !== undefined && change.currentValue !== undefined) {
    const values = el('div', 'md-change-description');
    values.append(el('span', 'md-change-removed', change.previousValue), document.createTextNode(' → '), el('span', 'md-change-inserted', change.currentValue));
    card.append(values);
  }
  if (!editor && change.kind === 'moved' && change.baseLines) {
    card.append(el('div', 'md-change-description', `Moved from line ${change.baseLines.from} → line ${change.lines.from}`));
  }
  const info = el('div', 'md-change-description', description(change));
  const hash = /^(.*?)\b([0-9a-f]{7,40})\b(.*)$/.exec(source);
  if (hash) {
    const link = el('button', 'md-change-link', hash[2]);
    link.type = 'button';
    link.title = 'Open this commit';
    link.setAttribute('aria-label', 'Open commit ' + hash[2]);
    link.addEventListener('click', () => post({ type: 'changesOpenCommit', commit: hash[2] }));
    info.append(document.createTextNode((description(change) ? ' · ' : '') + hash[1]), link, document.createTextNode(hash[3]));
  } else if (source) info.append(document.createTextNode((description(change) ? ' · ' : '') + source));
  card.append(info, identity);
  const actions = el('div', 'md-change-actions');
  head.append(actions);
  const button = (label: string, icon: string[], run: () => void, disabled = false) => {
    const b = el('button', 'md-change-button md-change-icon');
    b.append(svg(...icon));
    b.title = label;
    b.setAttribute('aria-label', label);
    b.type = 'button';
    b.disabled = disabled;
    b.addEventListener('click', run);
    actions.append(b);
  };
  if (author?.commit) button('Open commit', ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M3 12h5', 'M16 12h5'], () => post({ type: 'changesOpenCommit', commit: author.commit! }));
  if (editor) button('Restore', ['M9 14 4 9l5-5', 'M4 9h10a6 6 0 0 1 0 12h-3'], () => { if (restoreChange(editor, change, currentBody)) close(); }, !restoreTransaction(editor, change, currentBody));
  const oldText = change.removedMarkdown ?? change.removed.map(word => word.text).join(' ');
  button('Copy old text', ['M8 8h11v12H8z', 'M5 16V4h11'], () => post({ type: 'copyText', text: oldText }), !oldText);
  card.append(closeButton(close));
  card.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ' || event.key === 'Tab') event.stopPropagation(); });
  document.body.append(card);
  return card;
}
