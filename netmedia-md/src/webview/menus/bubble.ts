// Selection toolbar: block conversion, formatting and document actions.
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { BubbleMenu } from '@tiptap/extension-bubble-menu';
import { currentLabel } from '../blocks/blocks';
import { Popup, closeOnOutside, el } from './popup';
import type { PopItem } from './popup';
import { askUrl } from './prompt';
import { listLinkTargets, onHostMessage, post } from '../bridge';
import { I } from './icons';
import { sourceProjection } from '../sync';
import { ghostSourceHash } from '../../shared/ghostSource';
import { splitFrontmatter } from '../markdown/markdown';
import { isTextRange, selectionTarget, sourceBlocks } from '../changes/selectionRange';
import { AllSelection, TextSelection, type Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import type { Node as PMNode } from '@tiptap/pm/model';
import { toast } from '../toast';
import { turnIntoItems } from './turnInto';
import { shortcutLabel, type ShortcutChord } from '../shortcuts';
import { bubbleMoreItems } from '../pageActions';
import { editMarkActive, hasEditMark, removeEditMarks, setEditMark } from './editMarks';
import { ADDED_KEY, DELETED_KEY } from './editMarkMenu';

type BubbleAction = {
  label: string | (() => SVGElement);
  title: string;
  shortcut: ShortcutChord;
  cls: string;
  active?: (editor: Editor) => boolean;
  run: (editor: Editor) => void;
};

const BUBBLE: BubbleAction[] = [
  { label: 'B', title: 'Bold', shortcut: 'Mod+B', cls: 'b', active: (e) => e.isActive('bold'), run: (e) => e.chain().focus().toggleBold().run() },
  { label: 'I', title: 'Italic', shortcut: 'Mod+I', cls: 'i', active: (e) => e.isActive('italic'), run: (e) => e.chain().focus().toggleItalic().run() },
  { label: 'S', title: 'Strikethrough', shortcut: 'Mod+Shift+S', cls: 's', active: (e) => e.isActive('strike'), run: (e) => e.chain().focus().toggleStrike().run() },
  { label: '<>', title: 'Code', shortcut: 'Mod+E', cls: 'c', active: (e) => e.isActive('code'), run: (e) => e.chain().focus().toggleCode().run() },
  {
    label: I.link, title: 'Link', shortcut: 'Mod+K', cls: 'l', active: (e) => e.isActive('link'),
    run: (e) => {
      const cur = e.getAttributes('link').href ?? '';
      askUrl(e, 'Search files, # heading, or paste a URL', cur, (v) => {
        if (v === null) return;
        if (v === '') e.chain().focus().extendMarkRange('link').unsetLink().run();
        else e.chain().focus().extendMarkRange('link').setLink({ href: v }).run();
      }, { targets: listLinkTargets });
    },
  },
];

function canFormat(editor: Editor) {
  const { selection } = editor.state;
  return editor.isEditable && !selection.empty && !editor.isActive('codeBlock') && !editor.isActive('rawBlock') &&
    !('node' in selection);
}

/** Read the native range when a drag or Reading Mode has not updated the PM selection yet. */
function liveSelection(editor: Editor): Selection {
  const { view, state } = editor;
  const native = view.dom.ownerDocument.getSelection();
  if (!native || native.isCollapsed || !native.rangeCount) return state.selection;
  const range = native.getRangeAt(0);
  const dom = view.dom;
  const startInside = dom.contains(range.startContainer), endInside = dom.contains(range.endContainer);
  if ((!startInside && range.comparePoint(dom, 0) !== 0) ||
      (!endInside && range.comparePoint(dom, dom.childNodes.length) !== 0)) return state.selection;
  const from = startInside ? view.posAtDOM(range.startContainer, range.startOffset, 1) : 0;
  const to = endInside ? view.posAtDOM(range.endContainer, range.endOffset, -1) : state.doc.content.size;
  if (from < 0 || to > state.doc.content.size || from >= to) return state.selection;
  if (editor.isEditable && state.selection instanceof CellSelection &&
      from >= state.selection.from && to <= state.selection.to) return state.selection;
  if (from === 0 && to === state.doc.content.size) return new AllSelection(state.doc);
  return TextSelection.between(state.doc.resolve(from), state.doc.resolve(to));
}

export function bubbleExtensions(): Extension[] {
  const root = el('div', 'md-pop md-bubble');
  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', 'Formatting');
  // Not appended here: BubbleMenu inserts it on show() and removes it on hide(). Appending it ourselves left a
  // permanently visible copy at the page bottom (hide() is a no-op before the first show()).
  const turn = el('button', 'md-btn md-turn');
  turn.type = 'button';
  turn.title = 'Turn into';
  turn.setAttribute('aria-haspopup', 'menu');
  const turnLabel = el('span', 'md-turn-label', 'Text');
  turn.append(turnLabel, el('span', 'md-caret', '▾'));
  turn.addEventListener('mousedown', (e) => e.preventDefault());
  root.append(turn, el('span', 'md-sep'));
  const wordView = document.getElementById('editor')?.dataset.mode === 'edit';
  const items = BUBBLE.map((b) => {
    const btn = el('button', `md-btn ${b.cls}`);
    if (typeof b.label === 'string') btn.textContent = b.label;
    else btn.append(b.label());
    btn.type = 'button';
    btn.title = `${b.title} (${shortcutLabel(b.shortcut)})`;
    btn.setAttribute('aria-label', btn.title);
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    root.append(btn);
    return { b, btn };
  });
  const edits = el('button', 'md-btn md-edit-button');
  edits.type = 'button';
  edits.append(I.editMark());
  edits.title = 'Mark edit: added or deleted';
  edits.setAttribute('aria-label', edits.title);
  edits.setAttribute('aria-haspopup', 'menu');
  edits.addEventListener('mousedown', e => e.preventDefault());
  root.append(edits);
  // Word View only: send the selected lines to the AI chat set in mdEditor.aiChat (Claude Code, Copilot or clipboard).
  const ai = el('button', 'md-btn md-ai');
  ai.type = 'button';
  ai.append(I.sparkle());
  const aiLabel = (label: string) => { ai.title = label; ai.setAttribute('aria-label', label); };
  aiLabel('Send to Claude Code');
  ai.addEventListener('mousedown', e => e.preventDefault());
  if (wordView) root.append(el('span', 'md-sep'), ai);
  const more = el('button', 'md-btn md-more');
  more.append(I.more());
  more.type = 'button';
  more.title = 'More: copy and export';
  more.setAttribute('aria-label', 'More: copy and export');
  more.setAttribute('aria-haspopup', 'menu');
  more.addEventListener('mousedown', (e) => e.preventDefault());
  root.append(el('span', 'md-sep'), more);
  let drop: Popup | undefined;
  const closeDrop = () => drop?.close();
  const buttons = [turn, ...items.map(({ btn }) => btn), edits, ...(wordView ? [ai] : []), more];
  let active = turn;
  const focusButton = (button: HTMLButtonElement) => {
    active.tabIndex = -1;
    active = button;
    active.tabIndex = 0;
    active.focus({ preventScroll: true });
  };
  buttons.slice(1).forEach((button) => { button.tabIndex = -1; });

  let loaded: { source: string; doc: PMNode } | undefined;
  let changed = false;
  const sendSelection = (editor: Editor) => {
    const selection = liveSelection(editor);
    if (!isTextRange(selection)) { toast('Select text to send a reference.'); return; }
    const projection = sourceProjection();
    const { doc } = editor.state;
    const unchanged = !changed && loaded && doc.eq(loaded.doc) &&
      splitFrontmatter(loaded.source).frontmatter === splitFrontmatter(projection.source).frontmatter;
    const source = unchanged && loaded ? loaded.source : projection.source;
    const target = selectionTarget(doc, selection, sourceBlocks(editor, source, projection), source, projection);
    if (!target) { toast('This selection could not be matched to the Markdown source.'); return; }
    if (!unchanged) projection.flush();
    post({ type: 'sendSelectionToAi', ...target.lines, hash: ghostSourceHash(source) });
  };

  const sync = Extension.create({
    name: 'bubbleState',
    onBeforeCreate() {
      if (!wordView) return;
      const editor = this.editor;
      onHostMessage(message => {
        if (editor.isDestroyed) return;
        if (message.type === 'update') {
          queueMicrotask(() => {
            if (!editor.isDestroyed) { loaded = { source: message.markdown, doc: editor.state.doc }; changed = false; }
          });
        } else if (message.type === 'sendSelectionToAi') sendSelection(editor);
        else if (message.type === 'aiChatResult') toast(message.message);
        else if (message.type === 'aiChatSetting') {
          aiLabel(message.destination === 'copilot' ? 'Send to GitHub Copilot' :
            message.destination === 'clipboard' ? 'Copy reference to clipboard' : 'Send to Claude Code');
        }
      });
    },
    onTransaction({ transaction }) {
      if (transaction.docChanged) changed = true;
      // Block conversion, links and sending to AI need text in one place; several cells can only be marked.
      const cells = this.editor.state.selection instanceof CellSelection;
      for (const node of root.querySelectorAll<HTMLElement>(':scope > button, :scope > .md-sep'))
        node.hidden = cells && node !== edits;
      if (active.hidden) {
        active.tabIndex = -1;
        active = buttons.find(button => !button.hidden) ?? turn;
        active.tabIndex = 0;
      }
      edits.classList.toggle('on', hasEditMark(this.editor));
      for (const { b, btn } of items) {
        if (!b.active) continue;
        const on = b.active(this.editor);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-pressed', String(on));
      }
      turnLabel.textContent = currentLabel(this.editor);
      turn.setAttribute('aria-label', `Turn into (current: ${turnLabel.textContent})`);
    },
    onSelectionUpdate() { closeDrop(); },
    // ⌘K: the same link prompt as the bubble's Link button, on a selection or a link under the caret. Otherwise
    // the key is left alone so VS Code's ⌘K chords (⌘K ⌘W, ⌘K V …) keep working from this view.
    addKeyboardShortcuts() {
      return {
        'Alt-F10': () => {
          const { editor } = this;
          if (!canFormat(editor)) return false;
          if (!root.isConnected) editor.view.dispatch(editor.state.tr.setMeta('mdBubble', 'show'));
          focusButton(active);
          return true;
        },
        'Mod-k': () => {
          if (this.editor.state.selection.empty && !this.editor.isActive('link')) return false;
          BUBBLE.find((b) => b.cls === 'l')!.run(this.editor);
          return true;
        },
      };
    },
    onCreate() {
      const editor = this.editor;
      root.addEventListener('keydown', (event) => {
        if (event.isComposing || !buttons.includes(event.target as HTMLButtonElement)) return;
        const key = event.key;
        if (key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          editor.view.focus();
          return;
        }
        if (key === 'Enter' || key === ' ') event.stopPropagation();
        if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
        const visible = buttons.filter((button) => !button.hidden);
        const index = visible.indexOf(event.target as HTMLButtonElement);
        const next = key === 'Home' ? 0 : key === 'End' ? visible.length - 1 :
          (index + (key === 'ArrowRight' ? 1 : -1) + visible.length) % visible.length;
        event.preventDefault();
        event.stopPropagation();
        focusButton(visible[next]);
      });
      for (const { b, btn } of items) btn.addEventListener('click', () => b.run(editor));
      ai.addEventListener('click', () => { closeDrop(); sendSelection(editor); });
      // Both menus live inside the bubble, so focusing them doesn't blur the bubble away.
      const dropdown = (btn: HTMLElement, cls: string, label: string, items: () => PopItem[]) => () => {
        const open = drop && !drop.closed;
        const same = open && drop!.el.classList.contains(cls);
        closeDrop();
        if (same) { btn.focus({ preventScroll: true }); return; }
        drop = new Popup(cls, 'menu', label, { parent: root, onClose: () => { btn.setAttribute('aria-expanded', 'false'); drop = undefined; } });
        drop.setItems(items());
        btn.setAttribute('aria-expanded', 'true');
        const p = drop;
        closeOnOutside(p, btn);
        p.focus(btn);
      };
      turn.addEventListener('click', dropdown(turn, 'md-turn-menu', 'Turn into', () => turnIntoItems(editor, closeDrop)));
      const editItems = (): PopItem[] => {
        const choice = (title: string, name: 'docAdded' | 'docDeleted', key: ShortcutChord): PopItem => ({
          title, hint: shortcutLabel(key), section: 'Mark edit', checked: editMarkActive(editor, name), radio: true, current: editMarkActive(editor, name),
          icon: el('span', `md-edit ${name === 'docAdded' ? 'md-edit-added' : 'md-edit-deleted'}`, 'a'),
          run: () => { closeDrop(); setEditMark(editor, name); },
        });
        return [choice('Added', 'docAdded', ADDED_KEY), choice('Deleted', 'docDeleted', DELETED_KEY),
          ...(hasEditMark(editor) ? [{ title: 'Remove mark', icon: I.removeMark(), run: () => { closeDrop(); removeEditMarks(editor); } }] : [])];
      };
      edits.addEventListener('click', () => root.style.setProperty('--edit-menu-left', `${edits.offsetLeft}px`));
      edits.addEventListener('click', dropdown(edits, 'md-edit-menu', 'Mark edit', editItems));
      more.addEventListener('click', dropdown(more, 'md-more-menu', 'More', () => bubbleMoreItems(editor, closeDrop)));
    },
  });
  const menu = BubbleMenu.configure({
    element: root,
    pluginKey: 'mdBubble',
    shouldShow: ({ editor, view }) => canFormat(editor) && (view.hasFocus() || root.contains(document.activeElement)),
    options: { onHide: closeDrop },
  });
  return [menu, sync];
}
