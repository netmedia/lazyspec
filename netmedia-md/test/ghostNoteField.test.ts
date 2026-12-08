import { afterEach, describe, expect, it, vi } from 'vitest';
import { ghostNoteField } from '../src/webview/ghostNoteField';

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

function mount({ draft = false, note = 'Existing note' } = {}) {
  const save = vi.fn(async () => {});
  const action = vi.fn(async () => {});
  const control = ghostNoteField({ draft, note, kind: 'todo', save, action, cancel: () => {} });
  document.body.append(control.root);
  const field = control.root.querySelector('textarea')!;
  return { control, field, save, action };
}

describe('inline ghost note field', () => {
  it('only writes a draft after it leaves focus and the debounce expires', async () => {
    vi.useFakeTimers();
    const { control, field, save } = mount({ draft: true, note: '' });
    control.focus();
    field.value = 'Draft text';
    field.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(500);
    expect(save).not.toHaveBeenCalled();
    field.blur();
    await vi.advanceTimersByTimeAsync(319);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledExactlyOnceWith('todo', 'Draft text');
    control.dispose();
  });

  it('keeps focus within the note and deletes from the local action menu', async () => {
    vi.useFakeTimers();
    const { control, field, save, action } = mount();
    const more = control.root.querySelector<HTMLButtonElement>('.md-ghost-more')!;
    control.focus();
    field.value = 'Pending edit';
    more.focus();
    await vi.advanceTimersByTimeAsync(400);
    expect(save).not.toHaveBeenCalled();
    more.click();
    [...control.root.querySelectorAll('button')].find(button => button.textContent === 'Delete')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(action).toHaveBeenCalledExactlyOnceWith('delete');
    expect(save).not.toHaveBeenCalled();
    control.dispose();
  });
});
