// The link box without an editor: a floating input anchored at a rect, with a combobox of project files. Nothing
// typed shows the files as a folder tree (ARIA tree; ←/→ close/open folders); typing shows ranked matches
// (linkSuggest.ts), "#" this page's headings when a provider is given, and a pasted URL is taken as typed.
// Shared by askUrl (prompt.ts), the "Link to page" pickers and the standalone build (linkPromptEntry.ts).
import { I } from './icons';
import { el, svg } from './popup';
import { suggestLinks } from './linkSuggest';
import type { HeadingLike, LinkSuggestion } from './linkSuggest';
import { buildLinkTree, foldersOf, visibleRows } from './linkTree';
import type { PromptTarget, TreeNode, TreeRow } from './linkTree';
import type { LinkTarget } from '../../protocol';

export type { PromptTarget } from './linkTree';
export interface LinkPromptOptions {
  /** Viewport rect the box opens below (a caret from coordsAtPos, a selection's getBoundingClientRect()). */
  anchorRect: { left: number; bottom: number };
  /** Text in the box when it opens (the current href when editing a link). */
  initial?: string;
  placeholder?: string;
  /** Accessible name of the suggestion list. */
  label?: string;
  /** Files to offer; a function is called once when the box opens. Without it the box is a plain URL input. */
  targets?: PromptTarget[] | (() => PromptTarget[] | Promise<PromptTarget[]>);
  /** This page's headings for "#…"; without it "#" offers nothing. */
  headings?: () => HeadingLike[];
  /** Kind listed first at equal match; an image box ('image') keeps the flat list with nothing typed. */
  prefer?: 'page' | 'image';
  /** Select the first match while typing, so Enter picks it (page pickers); otherwise Enter takes the typed text. */
  pickFirst?: boolean;
  /** Shows a "Remove link" button; called instead of `done`. */
  onRemove?: () => void;
  /** The picked or typed href (`target` when picked from the list), or null on Esc, Tab or leaving the box. */
  done: (href: string | null, target?: PromptTarget) => void;
  /** Runs when the box closes by keyboard or a pick; default: focus what had focus when it opened. */
  restoreFocus?: () => void;
  /** Where the box is appended (default document.body). */
  parent?: HTMLElement;
}
export interface LinkPromptHandle { readonly element: HTMLDivElement; close(): void }

type Row = { tree: TreeRow } | { item: LinkSuggestion };

let boxes = 0;
const fileIcon = () => svg('M7 3h7l4 4v14H7z', 'M14 3v4h4');
const icon = (kind: LinkSuggestion['kind']) => (kind === 'page' ? I.page() : kind === 'image' ? I.image() : kind === 'heading' ? '#' : fileIcon());
const folderIcon = () => svg('M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z');
const chevron = () => svg('M9 6l6 6-6 6');
const keyOf = (n: TreeNode) => (n.type === 'folder' ? `d:${n.path}` : `f:${n.target.href}`);
const asLinkTarget = (t: PromptTarget): LinkTarget => ({ ...t, kind: t.kind ?? 'page' });

function badges(list: string[] | undefined) {
  const wrap = el('span', 'md-badges');
  for (const b of list ?? []) wrap.append(el('span', 'md-badge', b));
  return list?.length ? wrap : undefined;
}

export function openLinkPrompt(o: LinkPromptOptions): LinkPromptHandle {
  const origin = document.activeElement;
  const box = el('div', 'md-pop md-ask');
  const input = el('input', 'md-input');
  input.placeholder = o.placeholder ?? '';
  input.value = o.initial ?? '';
  input.setAttribute('aria-label', o.label ?? o.placeholder ?? 'Link');
  box.append(input);
  box.style.left = `${Math.max(8, Math.min(o.anchorRect.left, window.innerWidth - 480)) + window.scrollX}px`;
  box.style.top = `${o.anchorRect.bottom + window.scrollY + 6}px`;

  let finished = false;
  const close = (restore: boolean) => {
    if (finished) return false;
    finished = true;
    box.remove();
    if (restore) (o.restoreFocus ?? (() => { if (origin instanceof HTMLElement) origin.focus({ preventScroll: true }); }))();
    return true;
  };
  const finish = (v: string | null, restore = true, target?: PromptTarget) => { if (close(restore)) o.done(v, target); };

  const status = el('div', 'md-empty md-ask-status');
  status.setAttribute('role', 'status');
  const list = el('div', 'md-ask-list');
  list.id = `md-ask-list-${++boxes}`;
  list.setAttribute('aria-label', o.label ?? 'Files in this project');
  let rows: Row[] = [];
  let sel = -1;
  let sources: PromptTarget[] = [];
  let targets: LinkTarget[] = [];
  let tree: TreeNode[] = [];
  const open = new Set<string>();
  let treeMode = false;

  const pick = (row: Row) => {
    if ('item' in row) finish(row.item.href, true, sources.find((t) => t.href === row.item.href));
    else if (row.tree.node.type === 'file') finish(row.tree.node.target.href, true, row.tree.node.target);
    else toggle(row.tree.node.path);
  };
  const drawRow = (row: Row, i: number) => {
    const r = el('div', `md-row${i === sel ? ' sel' : ''}`);
    r.id = `${list.id}-${i}`;
    r.setAttribute('aria-selected', String(i === sel));
    const ic = el('span', 'md-ic');
    ic.setAttribute('aria-hidden', 'true');
    const text = el('span', 'md-text');
    let marks: HTMLElement | undefined;
    if ('tree' in row) {
      const { node, level, posinset, setsize } = row.tree;
      r.classList.add('md-tree-row');
      r.style.setProperty('--md-depth', String(level - 1));
      r.setAttribute('role', 'treeitem');
      r.setAttribute('aria-level', String(level));
      r.setAttribute('aria-posinset', String(posinset));
      r.setAttribute('aria-setsize', String(setsize));
      const twisty = el('span', 'md-twisty');
      twisty.setAttribute('aria-hidden', 'true');
      if (node.type === 'folder') {
        r.setAttribute('aria-expanded', String(open.has(node.path)));
        twisty.append(chevron());
        ic.append(folderIcon());
        text.append(el('span', 'md-title', node.name), el('span', 'md-desc', `${node.path}/`));
        marks = el('span', 'md-hint', String(node.count));
      } else {
        ic.append(icon(node.target.kind ?? 'page'));
        text.append(el('span', 'md-title', node.target.title), el('span', 'md-desc', node.target.detail));
        marks = badges(node.target.badges);
      }
      r.append(twisty);
    } else {
      r.setAttribute('role', 'option');
      const ch = icon(row.item.kind);
      if (typeof ch === 'string') ic.textContent = ch; else ic.append(ch);
      text.append(el('span', 'md-title', row.item.label), el('span', 'md-desc', row.item.detail));
      marks = badges(row.item.badges);
    }
    r.append(ic, text);
    if (marks) r.append(marks);
    r.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the input
    r.addEventListener('click', () => { sel = i; pick(row); });
    return r;
  };
  const render = () => {
    list.setAttribute('role', treeMode ? 'tree' : 'listbox');
    list.replaceChildren(...rows.map(drawRow));
    const shown = rows.length > 0;
    list.hidden = !shown;
    box.classList.toggle('md-ask-open', shown);
    if (o.targets) {
      input.setAttribute('aria-expanded', String(shown));
      input.setAttribute('aria-haspopup', treeMode ? 'tree' : 'listbox');
    }
    if (sel >= 0 && list.children[sel]) {
      const row = list.children[sel];
      input.setAttribute('aria-activedescendant', row.id);
      const bounds = list.getBoundingClientRect();
      const option = row.getBoundingClientRect();
      if (option.top < bounds.top) list.scrollTop += option.top - bounds.top;
      else if (option.bottom > bounds.bottom) list.scrollTop += option.bottom - bounds.bottom;
    } else input.removeAttribute('aria-activedescendant');
  };
  const treeRows = () => visibleRows(tree, open).map((tree) => ({ tree }));
  const toggle = (path: string, to = !open.has(path)) => {
    const key = 'tree' in (rows[sel] ?? {}) ? keyOf((rows[sel] as { tree: TreeRow }).tree.node) : undefined;
    if (to) open.add(path); else open.delete(path);
    rows = treeRows();
    sel = key ? rows.findIndex((r) => 'tree' in r && keyOf(r.tree.node) === key) : -1;
    render();
  };
  const refresh = () => {
    treeMode = !input.value.trim() && o.prefer !== 'image' && tree.length > 0;
    rows = treeMode ? treeRows() : suggestLinks(input.value, targets, o.headings?.() ?? [], o.prefer).map((item) => ({ item }));
    sel = o.pickFirst && !treeMode && rows.length ? 0 : -1;
    render();
  };
  const load = (list: PromptTarget[]) => {
    sources = list;
    targets = list.map(asLinkTarget);
    tree = buildLinkTree(list);
    for (const path of foldersOf(tree, input.value.trim()) ?? []) open.add(path);
    if (!finished) refresh();
  };

  if (o.targets) {
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id);
    list.hidden = true;
    box.append(list);
    input.addEventListener('input', refresh);
    box.append(status);
    const failed = () => { if (!finished) status.textContent = 'Could not load the file list. Type or paste a link.'; };
    try {
      const t = typeof o.targets === 'function' ? o.targets() : o.targets;
      if (Array.isArray(t)) load(t); else void Promise.resolve(t).then(load, failed);
    } catch { failed(); }
  }
  if (o.onRemove) {
    const remove = o.onRemove;
    const foot = el('div', 'md-ask-foot');
    const b = el('button', 'md-btn md-ask-remove', 'Remove link');
    b.type = 'button';
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the input (Safari never focuses a clicked button)
    b.addEventListener('click', () => { if (close(true)) remove(); });
    b.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); } });
    foot.append(b);
    box.append(foot);
  }

  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return; // IME composition
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    const row = rows[sel];
    const node = row && 'tree' in row ? row.tree : undefined;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
      handled();
      sel = e.key === 'ArrowDown' ? (sel + 1) % rows.length : sel <= 0 ? rows.length - 1 : sel - 1;
      render();
    } else if ((e.key === 'Home' || e.key === 'End') && sel >= 0 && !e.shiftKey) {
      handled(); // with a row active Home/End move in the list; otherwise they move the caret
      sel = e.key === 'Home' ? 0 : rows.length - 1;
      render();
    } else if (e.key === 'ArrowRight' && node) {
      handled();
      if (node.node.type !== 'folder') return;
      if (!open.has(node.node.path)) toggle(node.node.path, true);
      else if (node.node.children.length) { sel++; render(); }
    } else if (e.key === 'ArrowLeft' && node) {
      handled();
      if (node.node.type === 'folder' && open.has(node.node.path)) toggle(node.node.path, false);
      else if (node.parent) { const parent = node.parent; sel = rows.findIndex((r) => 'tree' in r && r.tree.node === parent); render(); }
    } else if (e.key === 'Enter') {
      handled();
      if (row) pick(row); else finish(input.value.trim());
    } else if (e.key === 'Escape' || (e.key === 'Tab' && (e.shiftKey || !o.onRemove))) {
      handled();
      finish(null);
    }
  });
  // A press inside the box never closes it: Safari does not focus a clicked button, so focusout has no relatedTarget.
  let pressing = false;
  box.addEventListener('pointerdown', () => { pressing = true; setTimeout(() => { pressing = false; }, 0); });
  box.addEventListener('focusout', (e) => {
    if (pressing || (e.relatedTarget instanceof Node && box.contains(e.relatedTarget))) return;
    finish(null, false);
  });
  (o.parent ?? document.body).append(box);
  input.focus({ preventScroll: true });
  input.select();
  return { element: box, close: () => finish(null, false) };
}
