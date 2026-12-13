// Connect bookmark commands, idle relocation, storage messages and editor landmarks.
import type { Editor, EditorEvents } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Selection, type Transaction } from '@tiptap/pm/state';
import { isBookmarkAnchor, MAX_BOOKMARKS, type BookmarkAnchor, type BookmarkCommand } from '../../protocol';
import { onHostMessage, post } from '../bridge';
import { isApplyingMarkdown } from '../sync';
import { toast } from '../toast';
import { anchorAt, blockAt, bookmarkItems, indexBlocks, relocateBookmark, sameAnchor, type BlockIndex } from './anchors';
import { adjacentBookmark, bookmarkShortcut } from './navigation';
import { bookmarkView } from './view';

type Located = { saved: BookmarkAnchor; at: BookmarkAnchor };
type Projection = { doc: PMNode; revision: number; index: BlockIndex; locations: Map<string, Located>; missing: Map<string, BookmarkAnchor> };
type Task = { action: BookmarkCommand | 'remove' | 'undo' | 'jump'; pos?: number; id?: string };
const controllers = new WeakMap<Editor, (pos?: number) => void>();

export function toggleBookmark(editor: Editor, pos?: number): void {
  controllers.get(editor)?.(pos);
}

/** Work in small batches, including when Chromium's idle timeout fires during continuous input. */
function idle(run: (more: () => boolean) => void): () => void {
  const request = window.requestIdleCallback?.bind(window);
  if (!request) {
    const timer = setTimeout(() => {
      const end = performance.now() + 3;
      run(() => performance.now() < end);
    });
    return () => clearTimeout(timer);
  }
  const callback = request(deadline => {
    const end = performance.now() + 3;
    run(() => performance.now() < end && (deadline.didTimeout || deadline.timeRemaining() > 1));
  }, { timeout: 1000 });
  return () => window.cancelIdleCallback(callback);
}

export function mountBookmarks(editor: Editor, changed: () => void) {
  const view = editor.view;
  const { dom } = view;
  let disposed = false;
  let snapshot: { revision: number; anchors: BookmarkAnchor[] } | undefined;
  let projection: Projection | undefined;
  const relocateIds = new Set<string>();
  let edits: Transaction[] = [];
  let replace = false;
  let documentVersion: number | undefined;
  let sent: { revision: number; version: number; doc: PMNode } | undefined;
  let lastJump: BookmarkAnchor | undefined;
  let removed: BookmarkAnchor | undefined;
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  let tasks: Task[] = [];
  let cancel: (() => void) | undefined;
  let work: Generator<void, Projection> | undefined;
  const controls = bookmarkView(view, id => enqueue({ action: 'remove', id }));
  const mac = /Mac/i.test(navigator.platform);

  function* project(doc: PMNode): Generator<void, Projection> {
    const previous = projection;
    const index = previous?.doc === doc ? previous.index : yield* indexBlocks(doc);
    const locations = new Map<string, Located>();
    const missing = new Map<string, BookmarkAnchor>();
    const relocate = (at: BookmarkAnchor) => relocateBookmark(at, index, previous?.index.blocks[at.index], replace ? [] : edits);
    for (const saved of snapshot?.anchors ?? []) {
      const old = previous?.locations.get(saved.id);
      const known = old && (sameAnchor(old.saved, saved) || sameAnchor(old.at, saved));
      const lost = previous?.missing.get(saved.id);
      const at = known ? previous?.doc === doc ? old.at : relocate(old.at) :
        lost && !replace && sameAnchor(lost, saved) ? undefined : relocateBookmark(saved, index);
      if (at) locations.set(saved.id, { saved, at });
      else missing.set(saved.id, saved);
      yield;
    }
    if (removed && previous?.doc !== doc) removed = relocate(removed);
    return { doc, revision: snapshot?.revision ?? 0, index, locations, missing };
  }

  function persist(current: Projection) {
    if (!snapshot?.anchors.length || documentVersion === undefined) return;
    if (sent?.doc === current.doc && sent.revision === snapshot.revision && sent.version === documentVersion) return;
    const found = snapshot.anchors.flatMap(anchor => {
      const located = current.locations.get(anchor.id);
      return !relocateIds.has(anchor.id) ? [anchor] : located ? [located.at] : [];
    });
    if (found.length === snapshot.anchors.length && found.every((anchor, i) => sameAnchor(anchor, snapshot!.anchors[i]))) return;
    sent = { doc: current.doc, revision: snapshot.revision, version: documentVersion };
    post({ type: 'bookmarkRelocate', revision: sent.revision, documentVersion: sent.version, anchors: found });
  }

  function jump(anchor: BookmarkAnchor, index: BlockIndex) {
    const block = index.blocks[anchor.index];
    const pos = block.pos + (anchor.offset || (block.node.isLeaf ? 0 : 1));
    view.focus();
    view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos))));
    lastJump = anchor;
    controls.reveal(anchor, index);
  }

  function runTask(task: Task, current: Projection) {
    const { locations, index } = current;
    const pos = task.pos ?? view.state.selection.head;
    const block = blockAt(index.blocks, pos);
    const anchors = [...locations.values()].map(({ at }) => at);
    const add = (at: BookmarkAnchor) => {
      if (locations.size >= MAX_BOOKMARKS) { toast(`Limit of ${MAX_BOOKMARKS} bookmarks in this file`); return; }
      locations.set(at.id, { saved: at, at });
      relocateIds.add(at.id);
      post({ type: 'bookmarkPut', anchor: at });
      changed();
    };
    const remove = (at: BookmarkAnchor) => {
      locations.delete(at.id);
      post({ type: 'bookmarkRemove', id: at.id });
      changed();
    };
    switch (task.action) {
      case 'toggle': {
        if (!block) return;
        const existing = anchors.find(a => a.index === block.index);
        if (existing) remove(existing);
        else add(anchorAt(index, block, window.crypto.randomUUID(), pos - block.pos));
        break;
      }
      case 'remove': {
        const at = task.id && locations.get(task.id)?.at;
        if (!at) return;
        removed = at;
        clearTimeout(undoTimer);
        undoTimer = setTimeout(() => { removed = undefined; }, 5000);
        remove(at);
        controls.removed(() => enqueue({ action: 'undo' }));
        break;
      }
      case 'undo': {
        clearTimeout(undoTimer);
        if (removed && !anchors.some(a => a.index === removed?.index)) add(removed);
        removed = undefined;
        break;
      }
      case 'next':
      case 'previous': {
        if (!block) return;
        const from = lastJump ?? anchorAt(index, block, '', pos - block.pos);
        const anchor = adjacentBookmark(anchors, from, task.action === 'next' ? 1 : -1);
        if (anchor) jump(anchor, index);
        break;
      }
      case 'list': post({ type: 'bookmarkItems', items: bookmarkItems(anchors, index) }); break;
      case 'jump': {
        const at = task.id && locations.get(task.id)?.at;
        if (at) jump(at, index);
        break;
      }
    }
  }

  function schedule() {
    if (disposed || !snapshot || cancel) return;
    if (!snapshot.anchors.length && !projection?.locations.size && !removed && !tasks.length) {
      projection = undefined;
      edits = [];
      return;
    }
    cancel = idle(more => {
      cancel = undefined;
      const previous = projection;
      let current = previous;
      if (current?.doc !== view.state.doc || current.revision !== snapshot?.revision) {
        work ??= project(view.state.doc);
        let result = work.next();
        while (!result.done && more()) result = work.next();
        if (!result.done) { schedule(); return; }
        current = result.value;
      }
      const repaint = projection?.doc !== current.doc || projection.locations.size !== current.locations.size ||
        [...current.locations].some(([id, { at }]) => projection?.locations.get(id)?.at.index !== at.index ||
          projection.locations.get(id)?.at.preview !== at.preview);
      projection = current;
      work = undefined;
      edits = [];
      replace = false;
      if (repaint) changed();
      persist(current);
      const task = tasks.shift();
      if (task) runTask(task, current);
      if (tasks.length) schedule();
    });
  }

  function enqueue(task: Task) {
    tasks.push(task);
    schedule();
  }

  const transaction = ({ transaction, appendedTransactions }: EditorEvents['transaction']) => {
    if (!transaction.docChanged && !appendedTransactions.some(tr => tr.docChanged)) return;
    const changedDocs = [transaction, ...appendedTransactions].filter(tr => tr.docChanged);
    work = undefined;
    lastJump = undefined;
    snapshot?.anchors.forEach(anchor => relocateIds.add(anchor.id));
    const external = isApplyingMarkdown();
    if (external || edits.length >= 64) { replace = true; edits = []; }
    if (!external) {
      documentVersion = undefined;
      if (projection && !replace) edits.push(...changedDocs);
    }
    tasks = tasks.map(task => task.pos === undefined ? task : {
      ...task, pos: external ? undefined : changedDocs.reduce((pos, tr) => tr.mapping.map(pos, 1), task.pos),
    });
    schedule();
  };
  const selection = () => { lastJump = undefined; };
  const keydown = (event: KeyboardEvent) => {
    const action = bookmarkShortcut(event, mac);
    if (!snapshot || !action || (event.target instanceof Element && event.target.closest('input, textarea, select, button'))) return;
    if (event.repeat && action === 'toggle') { event.preventDefault(); event.stopPropagation(); return; }
    if (action !== 'toggle' && !snapshot.anchors.length && !projection?.locations.size) return;
    event.preventDefault();
    event.stopPropagation();
    enqueue({ action });
  };
  dom.addEventListener('keydown', keydown, true);
  editor.on('transaction', transaction);
  editor.on('selectionUpdate', selection);
  controllers.set(editor, pos => enqueue({ action: 'toggle', pos }));
  onHostMessage(message => {
    if (disposed) return;
    if (message.type === 'bookmarksState') {
      if (!Number.isSafeInteger(message.revision) || message.revision < (snapshot?.revision ?? 0) ||
          !Array.isArray(message.anchors) || message.anchors.length > MAX_BOOKMARKS || !message.anchors.every(isBookmarkAnchor)) return;
      if (!snapshot) message.anchors.forEach(anchor => relocateIds.add(anchor.id));
      else {
        const ids = new Set(message.anchors.map(anchor => anchor.id));
        for (const id of relocateIds) if (!ids.has(id)) relocateIds.delete(id);
      }
      snapshot = message;
      work = undefined;
      schedule();
    } else if (message.type === 'bookmarkCommand' && ['toggle', 'next', 'previous', 'list'].includes(message.action)) enqueue({ action: message.action });
    else if (message.type === 'bookmarkJump' && typeof message.id === 'string') enqueue({ action: 'jump', id: message.id });
    else if (message.type === 'update' || message.type === 'bookmarkDocumentVersion') {
      const version = message.version;
      if (typeof version === 'number' && version >= (documentVersion ?? 0)) {
        documentVersion = version;
        schedule();
      }
    }
  });

  return {
    layout() {
      if (projection?.doc !== view.state.doc) return controls.layout([], undefined);
      return controls.layout([...projection.locations.values()].map(({ at }) => at), projection.index);
    },
    dispose() {
      disposed = true;
      cancel?.();
      clearTimeout(undoTimer);
      work = undefined;
      controllers.delete(editor);
      dom.removeEventListener('keydown', keydown, true);
      editor.off('transaction', transaction);
      editor.off('selectionUpdate', selection);
      controls.dispose();
    },
  };
}
