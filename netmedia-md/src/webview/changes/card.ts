// Current-change card with author details and explicitly requested host review actions.
import type { Editor } from '@tiptap/core';
import type { LineAuthor } from '../../protocol';
import { post } from '../bridge';
import { el, svg } from '../menus/popup';
import { markGitHistory } from './historyLabel';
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

export function authorLabel(author?: LineAuthor, origin?: Change['origin']): string {
  if (origin === 'branch') return 'Committed on the branch' + (author?.commit ? ' · ' + author.author + ' · ' + author.commit.slice(0, 7) : '');
  return author?.commit ? author.author + ' · ' + author.commit.slice(0, 7) : author ? 'Not committed yet · you' : 'Author unavailable';
}

interface ReviewActions {
  acceptReason?: string;
  rejectReason?: string;
  run: (action: 'accept' | 'reject') => void;
}

export function closeButton(close: () => void): HTMLButtonElement {
  const button = el('button', 'md-change-close', '×');
  button.type = 'button';
  button.setAttribute('aria-label', 'Close');
  button.addEventListener('click', close);
  return button;
}

export function mountChangeCard(editor: Editor | undefined, change: Change, index: number, total: number, author: LineAuthor | undefined, source: string, close: () => void, review?: ReviewActions | '', gitBase = change.origin === 'branch'): HTMLElement {
  const card = el('div', 'md-pop md-change-card');
  if (change.origin === 'branch') card.classList.add('md-change-branch');
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', 'Current change');
  const head = el('div', 'md-change-head');
  head.append(el('strong', '', `Change ${index + 1} of ${total} · ${kindLabel(change)}`));
  card.append(head);
  const identity = el('div', 'md-change-author');
  const name = author?.commit ? author.author : author ? 'you' : 'Unknown';
  identity.append(el('span', 'md-change-avatar', name.split(/\s+/).slice(0, 2).map(part => part[0] ?? '').join('').toUpperCase()));
  const details = el('div', '');
  details.append(el('div', '', authorLabel(author, change.origin)));
  if (author?.commit) details.append(el('div', 'md-change-description', [author.date.slice(0, 10), author.summary].filter(Boolean).join(' · ')));
  identity.append(details);
  const { previousValue, currentValue } = change;
  const hasBothValues = previousValue !== undefined && currentValue !== undefined;
  if (hasBothValues || change.origin === 'branch' && (previousValue !== undefined || currentValue !== undefined)) {
    const values = el('div', 'md-change-description');
    if (previousValue !== undefined) {
      const previous = el('span', 'md-change-removed', previousValue);
      values.append(gitBase ? markGitHistory(previous) : previous);
    }
    if (hasBothValues) values.append(document.createTextNode(' → '));
    if (currentValue !== undefined) values.append(el('span', 'md-change-inserted', currentValue));
    card.append(values);
  }
  if (!editor && change.kind === 'moved' && change.baseLines) {
    card.append(el('div', 'md-change-description', `Moved from line ${change.baseLines.from} → line ${change.lines.from}`));
  }
  const info = el('div', 'md-change-description', description(change));
  const hash = /^(.*?)\b([0-9a-f]{7,40})\b(.*)$/.exec(source);
  if (hash) {
    const link = el('button', 'md-change-commit-link', hash[2]);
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
  const oldText = change.removedMarkdown ?? change.removed.map(word => word.text).join(' ');
  button('Copy old text', ['M8 8h11v12H8z', 'M5 16V4h11'], () => post({ type: 'copyText', text: oldText }), !oldText);
  if (change.origin !== 'branch') {
    const decisions = el('div', 'md-change-actions');
    for (const action of ['accept', 'reject'] as const) {
      const label = action === 'accept' ? 'Accept' : 'Reject';
      const reason = review ? (action === 'accept' ? review.acceptReason : review.rejectReason)
        : 'Open the document in Word View to review this change.';
      const control = el('button', 'md-change-button', label);
      control.type = 'button';
      control.disabled = !!reason;
      control.title = reason ?? (action === 'accept' ? 'Stage this change in Git' : 'Restore this change from the comparison base');
      control.addEventListener('click', () => { if (review && !reason) review.run(action); });
      decisions.append(control);
    }
    card.append(decisions);
  }
  card.append(closeButton(close));
  card.addEventListener('keydown', event => {
    if (!event.metaKey && !event.ctrlKey && !event.altKey && ['Enter', ' ', 'Tab'].includes(event.key)) event.stopPropagation();
  });
  document.body.append(card);
  return card;
}
