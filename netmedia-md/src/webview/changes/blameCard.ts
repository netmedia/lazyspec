// Accessible block history card and relative-date formatting.
import type { LineAuthor } from '../../protocol';
import { post } from '../bridge';
import { el } from '../menus/popup';
import type { BlockAuthors } from './blameBlocks';

export function relativeDate(date: string, now = Date.now()): string {
  const elapsed = Date.parse(date) - now;
  if (!Number.isFinite(elapsed)) return 'unknown date';
  const seconds = elapsed / 1000;
  const format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  if (Math.abs(seconds) < 60) return 'just now';
  for (const [unit, size] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]] as const) {
    if (Math.abs(seconds) >= size) return format.format(Math.trunc(seconds / size), unit);
  }
  return 'just now';
}

const absolute = (author: LineAuthor) => new Date(author.date).toLocaleString();

export function mountBlameCard(authors: BlockAuthors, anchor: HTMLElement, close: () => void): HTMLElement {
  const { latest, first, commits } = authors;
  const card = el('div', 'md-pop md-change-card md-blame-card');
  card.setAttribute('role', 'region');
  card.setAttribute('aria-label', commits ? 'Selection history' : 'Block history');
  card.tabIndex = -1;
  card.append(el('strong', '', latest.commit ? (commits ? 'Last changed by ' : 'Last updated by ') + latest.author : 'You · not committed yet'));
  if (latest.commit) {
    card.append(el('div', 'md-change-description', `${absolute(latest)} · ${relativeDate(latest.date)}`),
      el('div', 'md-blame-sha', latest.commit.slice(0, 7)), el('div', 'md-blame-subject', latest.summary));
  }
  if (first?.commit) card.append(el('div', 'md-change-description',
    `First added by ${first.author}, ${absolute(first)}, ${first.commit.slice(0, 7)}`));
  const actions = el('div', 'md-change-actions');
  const button = (label: string, run: () => void, parent = actions) => {
    const b = el('button', 'md-change-button', label);
    b.type = 'button';
    b.addEventListener('click', run);
    parent.append(b);
  };
  if (latest.commit) {
    const commit = latest.commit;
    button('Copy sha', () => post({ type: 'copyText', text: commit }));
    button('Open commit', () => post({ type: 'changesOpenCommit', commit }));
  }
  if (commits && commits.length > 1) {
    const list = el('div', 'md-blame-commits');
    list.append(el('strong', '', `${commits.length} commits touched this selection`));
    for (const author of commits.slice(0, 5)) {
      const row = el('div', 'md-blame-commit');
      row.append(el('div', 'md-change-description', `${author.author} · ${absolute(author)} · ${author.commit!.slice(0, 7)}`),
        el('div', 'md-blame-subject', author.summary));
      button('Open commit', () => post({ type: 'changesOpenCommit', commit: author.commit! }), row);
      list.append(row);
    }
    card.append(list);
  }
  button('Close', close);
  card.append(actions);
  card.addEventListener('keydown', e => { if (['Enter', ' ', 'Tab'].includes(e.key)) e.stopPropagation(); });
  document.body.append(card);
  positionBlameCard(card, anchor);
  return card;
}

export function positionBlameCard(card: HTMLElement, anchor: HTMLElement) {
  const rect = anchor.getBoundingClientRect();
  const width = card.offsetWidth, height = card.offsetHeight;
  card.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
  const top = rect.bottom + height + 8 < window.innerHeight ? rect.bottom + 4 : rect.top - height - 4;
  card.style.top = `${Math.max(8, Math.min(top, window.innerHeight - height - 8))}px`;
}
