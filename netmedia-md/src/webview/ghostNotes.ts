// Visual editor selection affordance and review decorations. The document and serializer remain untouched.
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ghostSourceHash } from '../shared/ghostSource';
import type { GhostMark, GhostOperation, HostMessage } from '../protocol';
import { onHostMessage, post } from './bridge';
import { ghostNoteField } from './ghostNoteField';
import { ghostMapping, ghostNotePosition } from './ghostMapping';
import { svg } from './menus/popup';
import { ghostProjection, revealSourceLine } from './sync';
import { toast } from './toast';

const key = new PluginKey<{ notes: DecorationSet; emphasis: DecorationSet }>('mdGhostNotes');
type Field = ReturnType<typeof ghostNoteField>;
type Request<T = GhostOperation> = T extends GhostOperation ? Omit<T, 'requestId'> : never;

export const GhostNotes = Extension.create({
  name: 'ghostNotes',
  addProseMirrorPlugins() {
    return [new Plugin({
      key,
      state: {
        init: () => ({ notes: DecorationSet.empty, emphasis: DecorationSet.empty }),
        apply: (tr, value) => {
          const meta = tr.getMeta(key);
          return {
            notes: meta?.notes ?? value.notes.map(tr.mapping, tr.doc),
            emphasis: meta?.emphasis ?? value.emphasis.map(tr.mapping, tr.doc),
          };
        },
      },
      props: {
        decorations: state => {
          const marks = key.getState(state);
          if (!marks || marks.emphasis === DecorationSet.empty) return marks?.notes;
          return marks.notes.add(state.doc, marks.emphasis.find());
        },
      },
    })];
  },
});

export function mountGhostNotes(editor: Editor, cancelRestore: () => void): void {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'md-pop md-ghost-add';
  button.title = 'Add Ghost Note';
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-keyshortcuts', 'Meta+Alt+G Control+Alt+G');
  button.append(svg('M9 18h6', 'M10 22h4', 'M8 15c0-2-2-3-2-6a6 6 0 0 1 12 0c0 3-2 4-2 6'));
  button.hidden = true;
  document.body.append(button);

  let available = false;
  let target: { from: number; to: number; doc: typeof editor.state.doc } | undefined;
  let frame: number | undefined;
  let requestId = 0;
  let draft: { from: number; to: number; doc: typeof editor.state.doc; field: Field } | undefined;
  const fields = new Map<string, Field>();
  const waiting = new Map<number, (error?: string) => void>();
  let snapshot: { hash: number; marks: GhostMark[] } | undefined;
  let mappedDoc = editor.state.doc;
  const ranges = new Map<string, { from: number; to: number; kind: GhostMark['kind'] }>();
  let hovered: string | undefined;
  let jump: { doc: typeof editor.state.doc; from: number; to: number } | undefined;
  let jumpTimer: ReturnType<typeof setTimeout> | undefined;
  let sourceLink: HTMLButtonElement | undefined;
  let focused: string | undefined;

  function emphasis(): DecorationSet {
    const id = focused ?? hovered;
    const doc = editor.state.doc;
    const range = id && mappedDoc === doc ? ranges.get(id) : undefined;
    if (jump?.doc === doc && !range) {
      return DecorationSet.create(doc, [Decoration.inline(jump.from, jump.to, { class: 'md-ghost-jump' })]);
    }
    return range ? DecorationSet.create(doc, [
      Decoration.inline(range.from, range.to, { class: 'md-ghost-related md-ghost-' + range.kind }),
    ]) : DecorationSet.empty;
  }

  function bindSelection(id: string, field: Field): void {
    const refresh = () => editor.view.dispatch(editor.state.tr.setMeta(key, { emphasis: emphasis() }));
    field.root.addEventListener('pointerenter', () => { hovered = id; refresh(); });
    field.root.addEventListener('pointerleave', () => { if (hovered === id) { hovered = undefined; refresh(); } });
    field.root.addEventListener('focusin', () => { focused = id; refresh(); });
    field.root.addEventListener('focusout', event => {
      if (event.relatedTarget instanceof Node && field.root.contains(event.relatedTarget)) return;
      if (focused === id) { focused = undefined; refresh(); }
    });
  }

  function send(operation: Request): Promise<void> {
    return new Promise((resolve, reject) => {
      const id = ++requestId;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error('The ghost note did not finish saving. Leave the field again to retry.'));
      }, 8000);
      waiting.set(id, error => {
        clearTimeout(timer);
        if (error) reject(new Error(error));
        else resolve();
      });
      post({ ...operation, requestId: id });
    });
  }

  function updateButton() {
    frame = undefined;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    if (!available || draft || document.activeElement?.closest('.md-ghost-note') || !range || range.collapsed || !editor.view.dom.contains(range.commonAncestorContainer)) {
      if (document.activeElement !== button) { button.hidden = true; target = undefined; }
      return;
    }
    try {
      const from = editor.view.posAtDOM(range.startContainer, range.startOffset);
      const to = editor.view.posAtDOM(range.endContainer, range.endOffset);
      const rect = Array.from(range.getClientRects()).reverse().find(rect =>
        rect.width > 0 && rect.bottom >= 0 && rect.top <= window.innerHeight);
      if (from >= to || !rect) {
        button.hidden = true;
        target = undefined;
        return;
      }
      target = { from, to, doc: editor.state.doc };
      button.style.left = `${Math.min(window.innerWidth - 36, Math.max(4, rect.right - 28))}px`;
      button.style.top = `${rect.bottom + 36 < window.innerHeight ? rect.bottom + 4 : Math.max(4, rect.top - 32)}px`;
      button.hidden = false;
    } catch {
      button.hidden = true;
      target = undefined;
    }
  }

  const queue = () => { frame ??= requestAnimationFrame(updateButton); };
  document.addEventListener('selectionchange', queue);
  window.addEventListener('resize', queue);
  window.addEventListener('scroll', queue, { passive: true });
  button.addEventListener('pointerdown', event => event.preventDefault());
  button.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  document.addEventListener('keydown', keyboardShortcut, true);
  function keyboardShortcut(event: KeyboardEvent) {
    if (event.code !== 'KeyG' || !event.altKey || !(event.metaKey || event.ctrlKey) || event.shiftKey) return;
    updateButton();
    if (button.hidden || !target) return;
    event.preventDefault();
    event.stopPropagation();
    addNote();
  }
  button.addEventListener('click', addNote);

  function addNote() {
    const selected = target;
    if (!selected || selected.doc !== editor.state.doc) return;
    const projection = ghostProjection();
    const range = ghostMapping(selected.doc, projection.body, projection.starts, projection.prefix, projection.crlf)
      .sourceRange(selected.from, selected.to);
    if (!range || range.to - range.from > 16_384) {
      toast('This selection could not be matched to the Markdown source. Try a smaller passage.');
      return;
    }
    const captured = {
      ...range, hash: ghostSourceHash(projection.source),
      text: projection.source.slice(range.from, range.to),
    };
    const id = crypto.randomUUID();
    button.hidden = true;
    const dismiss = () => {
      draft?.field.dispose();
      draft = undefined;
      paint();
    };
    const field = ghostNoteField({
      kind: 'todo', note: '', draft: true,
      save: async (kind, note) => {
        projection.flush();
        await send({ type: 'addGhostNote', id, ...captured, kind, note });
        dismiss();
      },
      action: async () => {},
      cancel: dismiss,
    });
    bindSelection('ghost-draft', field);
    draft = { ...selected, field };
    paint();
    field.focus();
  }

  function widget(at: number, id: string, field: Field): Decoration {
    return Decoration.widget(at, () => field.root, {
      key: id, side: -1, stopEvent: () => true, ignoreSelection: true,
    });
  }

  function paint() {
    const doc = editor.state.doc;
    const decorations: Decoration[] = [];
    mappedDoc = doc;
    ranges.clear();
    if (snapshot) {
      const projection = ghostProjection();
      const matching = ghostSourceHash(projection.source) === snapshot.hash;
      if (!matching && !draft) return;
      const map = ghostMapping(doc, projection.body, projection.starts, projection.prefix, projection.crlf);
      const live = new Set<string>();
      for (const mark of matching ? snapshot.marks : []) {
        const range = map.visualRange(mark.from, mark.to);
        if (!range || range.from >= range.to) continue;
        live.add(mark.id);
        ranges.set(mark.id, { ...range, kind: mark.kind });
        let field = fields.get(mark.id);
        if (!field) {
          field = ghostNoteField({
            kind: mark.kind, note: mark.note, draft: false,
            save: (_kind, note) => send({ type: 'updateGhostNote', id: mark.id, note }),
            action: action => send({ type: 'actOnGhostNote', id: mark.id, action }),
            cancel: () => {},
          });
          bindSelection(mark.id, field);
          fields.set(mark.id, field);
        } else {
          field.sync(mark.note);
        }
        decorations.push(Decoration.inline(range.from, range.to, { class: 'md-ghost-range md-ghost-' + mark.kind, title: mark.note, 'data-md-ghost-anchor': mark.id }));
        field.root.setAttribute('aria-description', doc.textBetween(range.from, range.to, ' ').slice(0, 160));
        decorations.push(widget(ghostNotePosition(doc, range.from, range.to), mark.id, field));
      }
      if (matching) {
        for (const [id, field] of fields) if (!live.has(id)) { field.dispose(); fields.delete(id); }
      }
    }
    if (draft && draft.doc === doc) {
      decorations.push(Decoration.inline(draft.from, draft.to, { class: 'md-ghost-range md-ghost-todo', 'data-md-ghost-anchor': 'ghost-draft' }));
      ranges.set('ghost-draft', { ...draft, kind: 'todo' });
      decorations.push(widget(ghostNotePosition(doc, draft.from, draft.to), 'ghost-draft', draft.field));
    }
    if (focused && !ranges.has(focused)) focused = undefined;
    if (hovered && !ranges.has(hovered)) hovered = undefined;
    editor.view.dispatch(editor.state.tr.setMeta(key, { notes: DecorationSet.create(doc, decorations), emphasis: emphasis() }));
  }

  function flush() {
    if (draft) void draft.field.flush();
    for (const field of fields.values()) void field.flush();
  }
  window.addEventListener('blur', flush);
  window.addEventListener('pagehide', flush);
  function revealSelection(message: Extract<HostMessage, { type: 'revealGhostSelection' }>) {
    const projection = ghostProjection();
    const doc = editor.state.doc;
    if (ghostSourceHash(projection.source) !== message.hash) return;
    cancelRestore();
    const mapped = ghostMapping(doc, projection.body, projection.starts, projection.prefix, projection.crlf)
      .visualRange(message.from, message.to);
    if (!mapped) {
      revealSourceLine(message.line);
      return;
    }
    jump = { ...mapped, doc };
    const refresh = () => editor.view.dispatch(editor.state.tr.setMeta(key, { emphasis: emphasis() }));
    refresh();
    requestAnimationFrame(() => {
      if (editor.isDestroyed || editor.state.doc !== doc) return;
      const rect = editor.view.coordsAtPos(mapped.from);
      window.scrollBy({ top: rect.top - window.innerHeight * .28, behavior: 'instant' });
    });
    clearTimeout(jumpTimer);
    jumpTimer = setTimeout(() => { jump = undefined; refresh(); }, 3200);
  }

  onHostMessage(message => {
    if (message.type === 'ghostNoteLink') {
      if (sourceLink) return;
      sourceLink = document.createElement('button');
      sourceLink.className = 'md-ghost-source-link';
      sourceLink.type = 'button';
      sourceLink.textContent = 'Go to marked text';
      sourceLink.addEventListener('click', () => post({ type: 'goToGhostSelection' }));
      sourceLink.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      });
      editor.view.dom.before(sourceLink);
    } else if (message.type === 'revealGhostSelection') {
      revealSelection(message);
    } else if (message.type === 'ghostNotes') {
      available = message.available;
      snapshot = message;
      paint();
      queue();
    } else if (message.type === 'update' && snapshot) {
      queueMicrotask(paint);
    } else if (message.type === 'ghostNoteResult') {
      const done = waiting.get(message.requestId);
      waiting.delete(message.requestId);
      done?.(message.error);
    }
  });
  editor.on('destroy', () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    clearTimeout(jumpTimer);
    sourceLink?.remove();
    document.removeEventListener('selectionchange', queue);
    document.removeEventListener('keydown', keyboardShortcut, true);
    window.removeEventListener('resize', queue);
    window.removeEventListener('scroll', queue);
    window.removeEventListener('blur', flush);
    window.removeEventListener('pagehide', flush);
    draft?.field.dispose();
    for (const field of fields.values()) field.dispose();
    for (const done of waiting.values()) done('The editor closed.');
    waiting.clear();
    button.remove();
  });
}
