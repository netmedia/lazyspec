// Exercise inline edits, comment threads, concurrent updates and keyboard cancellation.
import { afterEach, expect, it, vi } from 'vitest';
import type { BookmarkAnchor } from '../../protocol';
import { annotationPopover } from './annotationPopover';

const mark: BookmarkAnchor = {
  id: 'a', index: 0, offset: 0, preview: 'A line', fingerprint: { block: 1, before: null, after: null },
  type: 'comment', name: 'Old name', note: 'First line', status: 'open',
  replies: [{ author: 'Writer', date: '2026-01-02T03:04:05Z', text: '<img src=x>' }],
};

function setup(mode: 'add' | 'edit' | 'setType' = 'edit') {
  const close = vi.fn();
  const actions = { edit: vi.fn(), reattach: vi.fn(), save: vi.fn(), reply: vi.fn(), remove: vi.fn(), next: vi.fn() };
  const editor = annotationPopover(mark, 2, mode, actions, close);
  const { root } = editor;
  document.body.append(root);
  editor.focus();
  return { ...editor, close, actions, name: root.querySelector<HTMLInputElement>('input[type=text]')!,
    note: root.querySelector('textarea')!, enter: (input: HTMLElement, key: string) =>
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key })) };
}
afterEach(() => document.body.replaceChildren());

it('trims names to 60 characters, supports unnamed annotations and keeps multiline notes', () => {
  const { root, name, note, enter, actions } = setup();
  expect(name).toBe(document.activeElement);
  expect(name.maxLength).toBe(60);
  name.value = 'x'.repeat(65);
  note.value = 'One\nTwo';
  root.querySelector<HTMLInputElement>('input[value=draft]')!.click();
  enter(name, 'Enter');
  expect(actions.save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'x'.repeat(60), note: 'One\nTwo', type: 'draft', status: undefined }), 2);
  name.value = '  ';
  enter(name, 'Enter');
  expect(actions.save).toHaveBeenLastCalledWith(expect.objectContaining({ name: undefined }), 2);
});

it('cancels via Escape, focuses the type switch and keeps the selected type accessible', () => {
  const { root, actions, enter, close } = setup('setType');
  expect(document.activeElement).toBe(root.querySelector('input[value=comment]'));
  enter(document.activeElement as HTMLElement, 'Escape');
  expect(actions.save).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledWith(true);
});

it('renders replies as plain text, posts a reply and syncs revision without discarding a draft', () => {
  const { root, name, actions, sync, enter } = setup();
  expect(root.querySelector('img')).toBeNull();
  expect(root.querySelector('.md-annotation-reply')?.textContent).toContain('<img src=x>');
  const reply = root.querySelector<HTMLTextAreaElement>('.md-annotation-thread textarea')!;
  reply.value = 'Looks good.';
  reply.dispatchEvent(new Event('input'));
  root.querySelector<HTMLButtonElement>('.md-annotation-thread button')!.click();
  expect(actions.reply).toHaveBeenCalledWith('a', 'Looks good.');
  name.value = 'Rename';
  sync({ ...mark, status: 'resolved', replies: [...mark.replies!, { author: 'B', date: 'now', text: 'Looks good.' }] }, 4);
  expect(root.querySelectorAll('.md-annotation-reply')).toHaveLength(2);
  expect(root.textContent).toContain('Reopen');
  enter(name, 'Enter');
  expect(actions.save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Rename', status: 'resolved' }), 4);
});

it('keeps a conflicting draft available for copying and blocks overwriting the external edit', () => {
  const { root, name, actions, sync, enter } = setup();
  name.value = 'My draft';
  sync({ ...mark, name: 'New external name' }, 3);
  enter(name, 'Enter');
  expect(name.value).toBe('My draft');
  expect(actions.save).not.toHaveBeenCalled();
  expect(root.querySelector('[role=status]')?.textContent).toContain('changed elsewhere');
});

it.each(['bug', 'question', 'todo'] as const)('reopens a resolved %s without showing a comment reply field', type => {
  const save = vi.fn();
  const actions = { edit: vi.fn(), reattach: vi.fn(), save, reply: vi.fn(), remove: vi.fn(), next: vi.fn() };
  const editor = annotationPopover({ ...mark, type, status: 'resolved', replies: undefined }, 4, 'edit', actions, vi.fn());
  expect(editor.root.querySelector<HTMLElement>('.md-annotation-thread')?.hidden).toBe(true);
  const reopen = [...editor.root.querySelectorAll('button')].find(button => button.textContent === 'Reopen');
  expect(reopen?.hidden).toBe(false);
  reopen?.click();
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ type, status: 'open' }), 4);
});
