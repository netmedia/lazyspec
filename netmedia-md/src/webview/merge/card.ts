// One accessible, block-anchored conflict card per view. The host owns all alternatives and edits.
import type { MergeCard, MergeChoice } from '../../protocol';

export function conflictCard(anchor: (line: number) => HTMLElement, choose: (id: number, choice: MergeChoice) => void) {
  const panel = document.createElement('section');
  panel.className = 'md-merge-card';
  panel.setAttribute('aria-label', 'Disk merge conflict');
  // Use native buttons for pointer, Space and Enter. Keep handled keys out of workbench shortcuts.
  panel.addEventListener('keydown', e => {
    if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) e.stopPropagation();
  });
  let cards: MergeCard[] = [], index = 0;
  function button(label: string, fn: () => void) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', fn);
    return b;
  }
  function show(navigate = false) {
    panel.remove();
    if (!cards.length) return;
    const card = cards[index];
    const head = document.createElement('header');
    const title = document.createElement('strong');
    title.textContent = 'Conflict ' + (index + 1) + ' of ' + cards.length;
    head.append(title);
    if (cards.length > 1) {
      for (const [label, step] of [['Previous', -1], ['Next', 1]] as const) {
        head.append(button(label, () => { index = (index + step + cards.length) % cards.length; show(true); }));
      }
    }
    const sides = document.createElement('div');
    sides.className = 'md-merge-sides';
    for (const [label, content] of [['Mine', card.mine], ['External', card.external]]) {
      const column = document.createElement('div'), caption = document.createElement('strong'), pre = document.createElement('pre');
      caption.textContent = label;
      pre.textContent = content || '(deleted)';
      column.append(caption, pre);
      sides.append(column);
    }
    const actions = document.createElement('footer');
    for (const choice of ['mine', 'external', 'both'] as const) actions.append(button('Keep ' + choice, () => choose(card.id, choice)));
    panel.replaceChildren(head, sides, actions);
    const block = anchor(card.line);
    document.body.append(panel); // never mount UI inside ProseMirror's editable DOM
    const place = () => { panel.style.top = (window.scrollY + block.getBoundingClientRect().bottom) + 'px'; };
    place();
    observer?.disconnect();
    observer?.observe(block);
    if (block.parentElement) observer?.observe(block.parentElement);
    if (navigate) {
      panel.scrollIntoView({ block: 'center' });
      head.querySelector('button')?.focus({ preventScroll: true });
    }
  }
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => {
    if (cards.length) panel.style.top = (window.scrollY + anchor(cards[index].line).getBoundingClientRect().bottom) + 'px';
  });
  return (next: MergeCard[]) => {
    observer?.disconnect();
    const id = cards[index]?.id;
    const same = next.findIndex(card => card.id === id);
    index = same >= 0 ? same : Math.max(0, Math.min(index, next.length - 1));
    cards = next;
    show();
  };
}
