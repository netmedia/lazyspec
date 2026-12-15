// Route annotation shortcuts and preserve queued command targets through document edits.
import type { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
import type { AnnotationType, BookmarkCommand } from '../../protocol';
import { mountAnnotationLightbulb } from '../annotate/lightbulb';
import { toast } from '../toast';
import { annotationTarget, bookmarkShortcut, type AnnotationTarget } from './navigation';

export type BookmarkTask = { action: Exclude<BookmarkCommand, 'comment'> | 'remove' | 'undo' | 'jump' | 'reattach'; target?: AnnotationTarget; annotationType?: AnnotationType; id?: string; reveal?: boolean; requestId?: number };
const controllers = new WeakMap<Editor, (task: BookmarkTask) => void>();

export function bookmarkCommandTask(action: BookmarkCommand): BookmarkTask {
  return action === 'comment' ? { action: 'add', annotationType: 'comment' } : { action };
}

export function suggestEdit(editor: Editor, from: number, to: number) {
  controllers.get(editor)?.({ action: 'suggest', target: { from, to, node: false } });
}

export function toggleBookmark(editor: Editor, at?: number | AnnotationTarget): void {
  runAt(editor, 'toggle', at);
}

export function addComment(editor: Editor, at?: number): void {
  runAt(editor, 'comment', at);
}

function runAt(editor: Editor, action: 'toggle' | 'comment', at?: number | AnnotationTarget): void {
  const enqueue = controllers.get(editor);
  if (!enqueue) return;
  const task = bookmarkCommandTask(action);
  if (typeof at === 'object') { enqueue({ ...task, target: at }); return; }
  const selected = annotationTarget(editor);
  const target = at === undefined || (at >= selected.from && at <= selected.to)
    ? selected : { from: at, to: at, node: false };
  enqueue({ ...task, target });
}

export function wireBookmarkCommands(editor: Editor, enqueue: (task: BookmarkTask) => void,
    ready: () => boolean, hasAnnotations: () => boolean) {
  const { dom } = editor.view;
  const keydown = (event: KeyboardEvent) => {
    if (!ready() || (event.target instanceof Element && event.target.closest('input, textarea, select, button'))) return;
    const command = bookmarkShortcut(event);
    if (!command) return;
    const task = bookmarkCommandTask(command);
    const navigation = task.action === 'next' || task.action === 'previous';
    if (navigation && !hasAnnotations()) return;
    event.preventDefault();
    event.stopPropagation();
    if (navigation || !event.repeat) enqueue(task);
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
