// Route annotation shortcuts and preserve queued command targets through document edits.
import type { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import type { AnnotationType, BookmarkCommand } from '../../protocol';
import { mountAnnotationLightbulb } from '../annotate/lightbulb';
import { toast } from '../toast';
import { annotationTarget, bookmarkShortcut, type AnnotationTarget } from './navigation';

export type BookmarkTask = { action: BookmarkCommand | 'remove' | 'undo' | 'jump' | 'reattach'; target?: AnnotationTarget; annotationType?: AnnotationType; id?: string; reveal?: boolean };
const controllers = new WeakMap<Editor, (task: BookmarkTask) => void>();

export function suggestEdit(editor: Editor, from: number, to: number) {
  controllers.get(editor)?.({ action: 'suggest', target: { from, to, node: false } });
}

export function toggleBookmark(editor: Editor, at?: number | AnnotationTarget): void {
  const enqueue = controllers.get(editor);
  if (!enqueue) return;
  if (typeof at === 'object') { enqueue({ action: 'toggle', target: at }); return; }
  const selected = annotationTarget(editor);
  const target = at === undefined || (at >= selected.from && at <= selected.to)
    ? selected : { from: at, to: at, node: false };
  enqueue({ action: 'toggle', target });
}

export function wireBookmarkCommands(editor: Editor, enqueue: (task: BookmarkTask) => void,
    ready: () => boolean, hasAnnotations: () => boolean) {
  const { dom } = editor.view;
  const mac = /Mac/i.test(navigator.platform);
  const keydown = (event: KeyboardEvent) => {
    const action = bookmarkShortcut(event, mac);
    if (!ready() || !action || (event.target instanceof Element && event.target.closest('input, textarea, select, button'))) return;
    if (event.repeat && (action === 'toggle' || action === 'add')) { event.preventDefault(); event.stopPropagation(); return; }
    if (action !== 'toggle' && action !== 'add' && !hasAnnotations()) return;
    event.preventDefault();
    event.stopPropagation();
    enqueue({ action });
  };
  dom.addEventListener('keydown', keydown, true);
  controllers.set(editor, enqueue);
  const disposeLightbulb = mountAnnotationLightbulb(editor, (action, target) => enqueue({ ...action, target }));
  return () => {
    disposeLightbulb();
    controllers.delete(editor);
    dom.removeEventListener('keydown', keydown, true);
  };
}

export function remapBookmarkTasks(tasks: BookmarkTask[], changedDocs: readonly Transaction[], external: boolean) {
  let cancelled = false;
  for (let i = tasks.length - 1; i >= 0; i--) {
    const task = tasks[i];
    if (!task.target) continue;
    if (external) {
      // setContent replaces the whole tree; never create or move an annotation at an unrelated caret.
      if (task.action === 'toggle' || task.action === 'add' || task.action === 'suggest' ||
        task.action === 'copyWithNotes' || task.action === 'reattach' ||
        (!task.id && (task.action === 'rename' || task.action === 'setType'))) {
        tasks.splice(i, 1);
        cancelled = true;
      } else task.target = undefined;
      continue;
    }
    for (const tr of changedDocs) {
      const { from, to } = task.target;
      const start = tr.mapping.map(from, 1);
      task.target.from = start;
      task.target.to = from === to ? start : Math.max(start, tr.mapping.map(to, -1));
    }
  }
  if (cancelled) toast('The document changed. Select the annotation target again.');
}
