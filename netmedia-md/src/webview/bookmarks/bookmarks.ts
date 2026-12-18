// Connect annotation commands and overlays to the host, projecting document changes in idle slices.
import type { Editor, EditorEvents } from '@tiptap/core';
import { skipTrailingNodeMeta } from '@tiptap/extensions';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Selection, type Transaction } from '@tiptap/pm/state';
import { isBookmarkAnchor, MAX_BOOKMARKS, MAX_SUGGESTION_TEXT, type BookmarkAnchor, type HostMessage } from '../../protocol';
import { onHostMessage, post } from '../bridge';
import { isApplyingMarkdown } from '../sync';
import { toast } from '../toast';
import { annotationAt, annotationRange, blockAt, bookmarkItems, indexBlocks, relocateAnnotation, sameAnchor, type BlockIndex } from './anchors';
import { adjacentBookmark, annotationTarget, type AnnotationTarget } from './navigation';
import { bookmarkView } from './view';
import { suggestionCommandSource, suggestionSource, type SuggestionSource } from './suggestionSource';
import { copyWithNotes } from './aiContext';
import { projectRegular, projectWhenIdle, type Projection } from './projection';
import { bookmarkCommandTask, remapBookmarkTasks, wireBookmarkCommands, type BookmarkTask } from './commands';

export { addComment, suggestEdit, toggleBookmark } from './commands';

export function mountBookmarks(editor: Editor, changed: () => void) {
  const view = editor.view;
  let disposed = false;
  let snapshot: Extract<HostMessage, { type: 'bookmarksState' }> | undefined;
  let loaded: { source: string; doc: PMNode } | undefined;
  let projection: Projection | undefined;
  let showResolved = false;
  let detachedSelection: { id: string; doc: PMNode; target: AnnotationTarget } | undefined;
  let edits: Transaction[] = [];
  let replace = false;
  let documentVersion: number | undefined;
  let sent: { revision: number; version: number; doc: PMNode } | undefined;
  let lastJump: BookmarkAnchor | undefined;
  let removed: BookmarkAnchor | undefined;
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  const tasks: BookmarkTask[] = [];
  let cancel: (() => void) | undefined;
  let work: Generator<void, Projection> | undefined;
  const controls = bookmarkView(editor, {
    edit: id => enqueue({ action: 'rename', id }),
    remove: id => enqueue({ action: 'remove', id }),
    reattach: id => {
      if (detachedSelection?.id === id && detachedSelection.doc === view.state.doc) {
        enqueue({ action: 'reattach', id, target: detachedSelection.target });
      } else toast('The document changed. Select the annotation target again.');
    },
    next: id => enqueue({ action: 'next', id }),
    save: (anchor, revision) => {
      if (snapshot?.revision !== revision) { toast('Annotations changed. Open the annotation again to edit it.'); return; }
      post({ type: 'annotationPut', revision, anchor });
    },
    reply: (id, text) => post({ type: 'annotationReply', id, text }),
    saveSuggestion: request => {
      if (request.target) suggestionCommandSource(view.state.doc, loaded).flush();
      post(request);
    },
    reviewSuggestion: (id, action) => {
      if (!snapshot) return;
      const source = action === 'discard' ? undefined : suggestionCommandSource(view.state.doc, loaded);
      source?.flush();
      post({ type: 'suggestionAction', id, action, revision: snapshot.revision, sourceHash: source?.hash });
    },
  });

  function* project(doc: PMNode): Generator<void, Projection> {
    const previous = projection;
    const index = previous?.doc === doc ? previous.index : yield* indexBlocks(doc);
    const locations: Projection['locations'] = new Map();
    const missing = new Map<string, BookmarkAnchor>();
    const relocate = (at: BookmarkAnchor) => relocateAnnotation(at, index, previous?.index, replace ? [] : edits);
    let mapping: SuggestionSource | undefined;
    for (const saved of snapshot?.anchors ?? []) {
      if (saved.suggestion) {
        const { current } = saved.suggestion;
        let visual: AnnotationTarget | undefined;
        if (current) {
          if (!mapping) {
            yield;
            const source = suggestionCommandSource(doc, loaded);
            mapping = suggestionSource(index, source.projection, source.loaded);
          }
          if (mapping.hash === snapshot?.sourceHash) visual = mapping.visual(current);
        }
        const at = visual && annotationAt(index, saved.id, visual.from, visual.to, visual.node);
        if (at) locations.set(saved.id, { saved, at: { ...at, ...saved, index: at.index, offset: at.offset,
          position: at.position, quote: at.quote, element: at.element, targetNode: at.targetNode, section: at.section } });
        else missing.set(saved.id, { ...saved, detached: true });
        yield;
        continue;
      }
      const at = yield* projectRegular(saved, index, previous, snapshot!.revision, replace ? [] : edits);
      if (at.detached) missing.set(saved.id, at);
      else locations.set(saved.id, { saved, at });
      yield;
    }
    if (removed && !removed.detached && previous?.doc !== doc) removed = yield* relocate(removed);
    return { doc, revision: snapshot?.revision ?? 0, index, locations, missing };
  }

  function persist(current: Projection) {
    if (!snapshot?.anchors.length || documentVersion === undefined) return;
    if (sent?.doc === current.doc && sent.revision === snapshot.revision && sent.version === documentVersion) return;
    const regular = snapshot.anchors.filter(anchor => !anchor.suggestion);
    const found = regular.map(anchor =>
      current.locations.get(anchor.id)?.at ?? current.missing.get(anchor.id) ?? anchor);
    if (found.every((anchor, i) => sameAnchor(anchor, regular[i]))) return;
    sent = { doc: current.doc, revision: snapshot.revision, version: documentVersion };
    post({ type: 'bookmarkRelocate', revision: sent.revision, documentVersion: sent.version, anchors: found });
  }

  function jump(anchor: BookmarkAnchor, index: BlockIndex) {
    const block = index.blocks[anchor.index];
    const pos = block.pos + (anchor.offset || (block.node.isLeaf || anchor.element ? 0 : 1));
    view.focus();
    view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos)))
      .setMeta(skipTrailingNodeMeta, true).setMeta('addToHistory', false));
    lastJump = anchor;
    controls.reveal(anchor, index);
    if (anchor.name) {
      const type = anchor.type ?? 'bookmark';
      toast(type[0].toUpperCase() + type.slice(1) + ': ' + anchor.name);
    }
  }

  function runTask(task: BookmarkTask, current: Projection) {
    const { locations, index } = current;
    const target = task.target ?? annotationTarget(editor);
    const pos = target.from;
    const block = blockAt(index.blocks, pos);
    const anchors = [...locations.values()].map(({ at }) => at);
    const add = (at: BookmarkAnchor) => {
      if (locations.size + current.missing.size >= MAX_BOOKMARKS) { toast(`Limit of ${MAX_BOOKMARKS} annotations in this file`); return false; }
      if (at.detached) current.missing.set(at.id, at);
      else locations.set(at.id, { saved: at, at });
      post({ type: 'bookmarkPut', anchor: at });
      redraw(current);
      return true;
    };
    const remove = (at: BookmarkAnchor) => {
      locations.delete(at.id);
      current.missing.delete(at.id);
      post({ type: 'bookmarkRemove', id: at.id });
      redraw(current);
    };
    switch (task.action) {
      case 'suggest': {
        if ((snapshot?.anchors.length ?? 0) >= MAX_BOOKMARKS) { toast(`Limit of ${MAX_BOOKMARKS} annotations in this file`); break; }
        const source = suggestionCommandSource(current.doc, loaded);
        const mapping = suggestionSource(index, source.projection, source.loaded);
        const range = mapping.selection(target);
        if (!range || range.to - range.from > MAX_SUGGESTION_TEXT) { toast('Select a smaller passage that maps to the Markdown source.'); break; }
        const at = annotationAt(index, window.crypto.randomUUID(), target.from, target.to, target.node);
        if (!at) break;
        const original = mapping.source.slice(range.from, range.to);
        const selector = { type: 'TextQuoteSelector' as const, exact: original, prefix: '', suffix: '' };
        controls.edit({ ...at, type: 'suggestion', suggestion: { original, proposed: original, selector } },
          index, current.revision, 'add', { ...range, original, sourceHash: mapping.hash });
        break;
      }
      case 'applySuggestions': {
        const source = suggestionCommandSource(current.doc, loaded);
        source.flush();
        post({ type: 'suggestionApplyAll', sourceHash: source.hash });
        break;
      }
      case 'copyWithNotes': {
        const source = suggestionCommandSource(current.doc, loaded);
        const mapping = suggestionSource(index, source.projection, source.loaded);
        const context = copyWithNotes(mapping, index, target, anchors);
        if (context === undefined) toast('This selection could not be matched to the Markdown source.');
        else post({ type: 'copyText', text: context });
        break;
      }
      case 'toggle':
      case 'add':
      case 'rename':
      case 'setType':
      case 'reattach': {
        if (task.id && (task.action === 'rename' || task.action === 'setType')) {
          const existing = locations.get(task.id)?.at ?? current.missing.get(task.id);
          if (!existing) return;
          if (existing.suggestion) {
            if (task.reveal && !existing.detached) controls.reveal(existing, index);
            controls.edit(existing, index, current.revision, existing.detached ? 'review' : 'edit');
            return;
          }
          if (existing.detached) detachedSelection = { id: existing.id, doc: current.doc, target };
          if (task.reveal && !existing.detached) controls.reveal(existing, index);
          controls.edit(existing, index, current.revision, task.action === 'rename' ? 'edit' : 'setType');
          return;
        }
        if (!block) return;
        const at = annotationAt(index, task.id ?? window.crypto.randomUUID(), target.from, target.to, target.node);
        if (!at) return;
        if (task.action === 'reattach' && task.requestId !== undefined) {
          const source = suggestionCommandSource(current.doc, loaded);
          source.flush();
          post({ type: 'annotationReattachTarget', requestId: task.requestId, anchor: at, sourceHash: source.hash });
          return;
        }
        const inBlock = anchors.filter(anchor => !anchor.suggestion && anchor.index === block.index);
        const exact = inBlock.filter(anchor => {
          if (at.element || anchor.element) {
            return at.offset === anchor.offset && at.element?.kind === anchor.element?.kind && at.element?.key === anchor.element?.key;
          }
          // Legacy point bookmarks match a caret in their original block after migration.
          if (!anchor.quote && !anchor.targetNode && !target.node && target.from === target.to) return true;
          if (at.targetNode !== anchor.targetNode) return false;
          if (!at.quote && !anchor.quote) return true;
          return !!at.position && at.position.start === anchor.position?.start && at.position.end === anchor.position?.end;
        });
        if (task.action === 'toggle') {
          const existing = exact.find(anchor => (anchor.type ?? 'bookmark') === 'bookmark');
          if (existing) {
            remove(existing);
            toast('Bookmark removed');
          } else if (add({ ...at, type: 'bookmark' })) toast('Bookmark added');
          break;
        }
        const existing = task.id ? locations.get(task.id)?.at ?? current.missing.get(task.id)
          : exact.find(anchor => !task.annotationType || task.annotationType === (anchor.type ?? 'bookmark')) ??
            (task.action === 'add' ? undefined : inBlock.find(anchor => {
            const range = annotationRange(anchor, index);
            return range && range.from <= pos && pos <= range.to;
          }));
        if (task.action === 'reattach') {
          if (existing) post({ type: 'annotationPut', revision: current.revision, anchor: {
            ...existing, targetNode: undefined, quote: undefined, endQuote: undefined, position: undefined, element: undefined, detached: undefined,
            unanchored: undefined, ...at,
          } });
        } else if (existing) {
          controls.edit(existing, index, current.revision, task.action === 'setType' ? 'setType' : 'edit');
        } else if (task.action === 'add') {
          if (locations.size + current.missing.size >= MAX_BOOKMARKS) { toast(`Limit of ${MAX_BOOKMARKS} annotations in this file`); break; }
          controls.edit({ ...at, type: task.annotationType ?? 'bookmark' }, index, current.revision, 'add');
        } else toast('No annotation at this position');
        break;
      }
      case 'remove': {
        const at = task.id && (locations.get(task.id)?.at ?? current.missing.get(task.id));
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
        if (removed && !locations.has(removed.id) && !current.missing.has(removed.id)) add(removed);
        removed = undefined;
        break;
      }
      case 'next':
      case 'previous': {
        if (!block) return;
        const offset = pos === block.pos + 1 ? 0 : pos - block.pos;
        const from = (task.id ? locations.get(task.id)?.at : lastJump) ?? { index: block.index, offset };
        const anchor = adjacentBookmark(anchors, from, task.action === 'next' ? 1 : -1);
        if (anchor) jump(anchor, index);
        break;
      }
      case 'list': {
        const items = bookmarkItems(anchors, index);
        for (const { id, index, offset, name, section, preview, quote, endQuote } of current.missing.values()) {
          const text = [quote?.exact, endQuote?.exact].filter(Boolean).join(' … ') || preview;
          items.push({ id, index, offset, name, preview: text.slice(0, 160), path: ['Detached', section].filter(Boolean).join(' · ').slice(0, 480) });
        }
        post({ type: 'bookmarkItems', items });
        break;
      }
      case 'jump': {
        const at = task.id && locations.get(task.id)?.at;
        if (at) jump(at, index);
        else if (task.id) {
          const detached = current.missing.get(task.id);
          if (detached) {
            detachedSelection = { id: detached.id, doc: current.doc, target };
            controls.edit(detached, index, current.revision, detached.suggestion ? 'review' : 'edit');
          }
        }
        break;
      }
    }
  }

  function redraw(current: Projection) {
    controls.setAnnotations([...current.locations.values()].map(({ at }) => at), current.index, current.revision,
      [...current.missing.values()]);
    changed();
  }

  function schedule() {
    if (disposed || !snapshot || cancel) return;
    if (!snapshot.anchors.length && !projection?.locations.size && !projection?.missing.size && !removed && !tasks.length) {
      projection = undefined;
      edits = [];
      return;
    }
    cancel = projectWhenIdle(more => {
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
      const repaint = previous !== current;
      projection = current;
      work = undefined;
      edits = [];
      replace = false;
      if (repaint) redraw(current);
      persist(current);
      const task = tasks.shift();
      if (task) runTask(task, current);
      if (tasks.length) schedule();
    });
  }

  function enqueue(task: BookmarkTask) {
    tasks.push({ ...task, target: task.target ?? annotationTarget(editor) });
    schedule();
  }

  const transaction = ({ transaction, appendedTransactions }: EditorEvents['transaction']) => {
    if (!transaction.docChanged && !appendedTransactions.some(tr => tr.docChanged)) return;
    const changedDocs = [transaction, ...appendedTransactions].filter(tr => tr.docChanged);
    work = undefined;
    lastJump = undefined;
    const external = isApplyingMarkdown();
    if (external || edits.length >= 64) { replace = true; edits = []; }
    if (!external) {
      documentVersion = undefined;
      if (projection && !replace) edits.push(...changedDocs);
    }
    remapBookmarkTasks(tasks, changedDocs, external);
    schedule();
  };
  const selection = () => { lastJump = undefined; };
  editor.on('transaction', transaction);
  editor.on('selectionUpdate', selection);
  const disposeCommands = wireBookmarkCommands(editor, enqueue, () => !!snapshot,
    () => !!(snapshot?.anchors.length || projection?.locations.size));
  onHostMessage(message => {
    if (disposed) return;
    if (message.type === 'bookmarksState') {
      if (!Number.isSafeInteger(message.revision) || message.revision < (snapshot?.revision ?? 0) ||
          !Array.isArray(message.anchors) || message.anchors.length > MAX_BOOKMARKS || !message.anchors.every(isBookmarkAnchor)) return;
      snapshot = message;
      work = undefined;
      schedule();
    } else if (message.type === 'bookmarkCommand' && ['toggle', 'next', 'previous', 'list', 'add', 'comment', 'rename', 'setType', 'suggest', 'applySuggestions', 'copyWithNotes'].includes(message.action)) {
      enqueue(bookmarkCommandTask(message.action));
    } else if (message.type === 'suggestionDiscarded') {
      controls.removed(() => post({ type: 'suggestionAction', id: message.id, action: 'undo', revision: snapshot?.revision ?? 0 }), 'Suggestion discarded');
    } else if (message.type === 'annotationShowResolved') {
      showResolved = message.show;
      changed();
    } else if (message.type === 'annotationReattachRequest') {
      enqueue({ action: 'reattach', id: message.id, requestId: message.requestId });
    } else if (message.type === 'annotationEdit') enqueue({
      action: message.action === 'edit' ? 'rename' : message.action, id: message.id, reveal: true,
    });
    else if (message.type === 'bookmarkJump' && typeof message.id === 'string') enqueue({ action: 'jump', id: message.id });
    else if (message.type === 'update' || message.type === 'bookmarkDocumentVersion') {
      if (message.type === 'update') queueMicrotask(() => {
        if (!disposed) loaded = { source: message.markdown, doc: view.state.doc };
      });
      const version = message.version;
      if (typeof version === 'number' && version >= (documentVersion ?? 0)) {
        documentVersion = version;
        schedule();
      }
    }
  });

  return {
    layout() {
      if (projection?.doc !== view.state.doc) return controls.layout([], undefined, showResolved);
      return controls.layout([...projection.locations.values()].map(({ at }) => at), projection.index, showResolved);
    },
    dispose() {
      disposed = true;
      cancel?.();
      clearTimeout(undoTimer);
      work = undefined;
      disposeCommands();
      editor.off('transaction', transaction);
      editor.off('selectionUpdate', selection);
      controls.dispose();
    },
  };
}
