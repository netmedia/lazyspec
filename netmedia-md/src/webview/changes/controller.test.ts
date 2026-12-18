// Change-card and command-palette requests through the editable Word View.
import { Editor } from '@tiptap/core';
import { afterEach, expect, it, vi } from 'vitest';
import { ghostSourceHash } from '../../shared/ghostSource';
import { onChangesBase, onChangesNavigate, onChangesState, onHostMessage, post } from '../bridge';
import { parse } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { sourceProjection } from '../sync';
import { acceptedText, rejectedEdits } from './reviewText';
import { mountChanges } from './controller';
import { changesKey, TrackChanges } from './plugin';

vi.mock('../bridge', () => ({
  onHostMessage: vi.fn(), onChangesBase: vi.fn(), onChangesState: vi.fn(), onChangesNavigate: vi.fn(), post: vi.fn(),
}));
vi.mock('../sync', () => ({ sourceProjection: vi.fn() }));
vi.mock('./blame', () => ({ mountBlame: () => () => {} }));
vi.mock('./claudeReference', () => ({ mountClaudeReference: () => {} }));

let editor: Editor;
afterEach(() => {
  editor?.destroy();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const base = 'old first\r\n\r\nold last';
const markdown = 'new first\r\n\r\nnew last';
const flush = vi.fn();

async function open(source: 'staged' | 'save' = 'staged', blocked?: string) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('scrollBy', vi.fn());
  const element = document.createElement('div');
  const top = document.createElement('div');
  top.className = 'md-top-row';
  const breadcrumb = document.createElement('button');
  breadcrumb.className = 'md-pathbar';
  top.append(breadcrumb);
  document.body.append(top, element);
  editor = new Editor({ element, extensions: [...extensions(), TrackChanges], content: parse(markdown) });
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 0, right: 0, top: 0, bottom: 10 });
  // An untouched document can differ from its visual projection in spelling or final newline.
  const projected = markdown + '\r\n';
  vi.mocked(sourceProjection).mockReturnValue({ source: projected, body: projected, starts: [0, 11], prefix: 0, crlf: true, flush });
  mountChanges(editor);
  const receive = vi.mocked(onHostMessage).mock.calls.at(-1)![0];
  receive({ type: 'update', version: 1, markdown });
  await Promise.resolve();
  vi.mocked(onChangesState).mock.calls[0][0]({ type: 'changesState', enabled: true });
  vi.mocked(onChangesBase).mock.calls[0][0]({ type: 'changesBase', source, baseId: 7, text: base, sources: [], label: source, blocked });
  const first = document.querySelector<HTMLButtonElement>('.md-change-marker')!;
  first.click();
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.md-change-card button')]
    .find(control => control.textContent === label)!;
  return { receive, button, first };
}

it('reviews the selected source hunk without editing the body or forwarding handled button keys', async () => {
  const { button, first } = await open();
  const forwarded = vi.fn();
  const accept = button('Accept');
  window.addEventListener('keydown', forwarded);
  try {
    for (const key of ['Enter', ' ', 'Tab']) {
      const press = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key });
      accept.dispatchEvent(press);
      expect(press.defaultPrevented).toBe(false); // Let the browser activate/focus the button.
    }
    expect(forwarded).not.toHaveBeenCalled();
    accept.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'k', metaKey: true }));
    expect(forwarded).toHaveBeenCalledTimes(1);
  } finally { window.removeEventListener('keydown', forwarded); }

  expect(flush).not.toHaveBeenCalled();
  const before = editor.state.doc;
  accept.click();
  const message = vi.mocked(post).mock.calls.at(-1)![0];
  expect(message).toMatchObject({ type: 'changesReview', action: 'accept', baseId: 7,
    sourceHash: ghostSourceHash(markdown.replaceAll('\r\n', '\n')) });
  if (message.type !== 'changesReview' || message.ranges === 'all') throw new Error('Expected a single hunk');
  let staged = base.replaceAll('\r\n', '\n');
  const current = markdown.replaceAll('\r\n', '\n');
  for (const range of [...message.ranges].reverse()) {
    staged = staged.slice(0, range.baseFrom) + current.slice(range.from, range.to) + staged.slice(range.baseTo);
  }
  expect(staged).toBe('new first\n\nold last');
  expect(flush).toHaveBeenCalledOnce();
  expect(editor.state.doc).toBe(before);
  expect(first.isConnected).toBe(false);
  document.querySelector<HTMLButtonElement>('.md-change-marker')!.click();
  button('Reject').click();
  expect(post).toHaveBeenLastCalledWith({ ...message, action: 'reject' });
  expect(editor.state.doc).toBe(before);
});

it('allows Reject against last save and explains why Accept is unavailable', async () => {
  const { button, receive } = await open('save');
  expect(button('Accept').disabled).toBe(true);
  expect(button('Accept').title).toMatch(/Git/);
  expect(button('Reject').disabled).toBe(false);
  receive({ type: 'changesReviewAll', action: 'accept' });
  expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'changesReview' }));
  receive({ type: 'changesReviewAll', action: 'reject' });
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'changesReview', action: 'reject', ranges: 'all' }));
});

it('flushes current typing for bulk review while the card diff is debounced', async () => {
  const { receive } = await open();
  editor.commands.insertContentAt(1, 'unsaved ');
  const projection = sourceProjection();
  vi.mocked(sourceProjection).mockReturnValue({ ...projection, source: 'unsaved ' + markdown });
  receive({ type: 'changesReviewAll', action: 'accept' });
  expect(flush).toHaveBeenCalledOnce();
  expect(post).toHaveBeenLastCalledWith({ type: 'changesReview', action: 'accept', baseId: 7, ranges: 'all',
    sourceHash: ghostSourceHash('unsaved ' + markdown.replaceAll('\r\n', '\n')) });
});

it('disables both decisions and shows the conflict reason', async () => {
  const reason = 'Resolve the merge conflict first.';
  const { button, receive } = await open('staged', reason);
  for (const label of ['Accept', 'Reject']) {
    expect(button(label).disabled).toBe(true);
    expect(button(label).title).toBe(reason);
  }
  receive({ type: 'changesReviewAll', action: 'reject' });
  expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'changesReview' }));
});

it('clears decorations, review controls and navigation for an unavailable base and restores tracked review', async () => {
  const { receive } = await open();
  const updateBase = vi.mocked(onChangesBase).mock.calls[0][0];
  const state = vi.mocked(onChangesState).mock.calls[0][0];
  const label = document.querySelector<HTMLElement>('.md-pathbar + .md-changes-base-status')!;
  const noReview = () => {
    expect(changesKey.getState(editor.state)?.find()).toEqual([]);
    expect(document.querySelector('.md-change-card, .md-change-ruler, .md-change-block, .md-change-inserted, .md-change-removed')).toBeNull();
    expect(vi.mocked(onChangesNavigate).mock.calls[0][0](1)).toBe(false);
    expect(post).toHaveBeenLastCalledWith({ type: 'changesStatus', current: 0, total: 0 });
  };
  expect(label.hidden).toBe(true);
  expect(changesKey.getState(editor.state)?.find().length).toBeGreaterThan(0);
  expect(document.querySelector('.md-change-card')).not.toBeNull();

  const unavailable = { label: 'Untracked', detail: 'Git has no version of this file. No changes are shown.' };
  const message = { type: 'changesBase', source: 'head', label: 'HEAD', text: null, sources: [], unavailable } satisfies Parameters<typeof updateBase>[0];
  updateBase(message);
  expect(label.hidden).toBe(false);
  expect(label.textContent).toBe(unavailable.label);
  expect(label.title).toBe(unavailable.detail);
  noReview();
  receive({ type: 'changesReviewAll', action: 'accept' });
  expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'changesReview' }));

  updateBase({ ...message, text: markdown, unavailable: undefined, baseId: 8 });
  expect(label.hidden).toBe(true);
  noReview();
  updateBase({ ...message, text: base, unavailable: undefined, baseId: 9 });
  expect(changesKey.getState(editor.state)?.find().length).toBeGreaterThan(0);

  updateBase(message);
  state({ type: 'changesState', enabled: false });
  expect(label.hidden).toBe(true);
  editor.destroy();
  expect(label.isConnected).toBe(false);
});

it('navigates committed and working changes and reviews only HEAD-relative source ranges', async () => {
  const { receive, button } = await open();
  const head = 'new first\n\ncommitted last';
  const current = markdown.replaceAll('\r\n', '\n');
  vi.mocked(onChangesBase).mock.calls[0][0]({ type: 'changesBase', source: 'branch', baseId: 8,
    text: 'old first\n\ncommitted last', head, sources: [], label: 'Branch · main' });
  expect(post).toHaveBeenLastCalledWith({ type: 'changesStatus', current: 0, total: 2 });
  const navigate = vi.mocked(onChangesNavigate).mock.calls[0][0];
  navigate(1);
  expect(document.querySelector('.md-change-card')?.textContent).toMatch(/committed on the branch/i);
  expect(button('Accept')).toBeUndefined();
  expect(button('Reject')).toBeUndefined();
  navigate(1);
  expect(post).toHaveBeenLastCalledWith({ type: 'changesStatus', current: 2, total: 2 });

  const assertWorkingReview = (action: 'accept' | 'reject') => {
    const message = vi.mocked(post).mock.calls.at(-1)![0];
    expect(message).toMatchObject({ type: 'changesReview', action, baseId: 8 });
    if (message.type !== 'changesReview' || message.ranges === 'all') throw new Error('Expected working ranges');
    expect(message.ranges.every(r => r.baseFrom >= head.indexOf('committed last'))).toBe(true);
    expect(acceptedText(head, current, message.ranges)).toBe(current);
    let restored = current;
    for (const edit of rejectedEdits(head, current, message.ranges, '\n').reverse()) {
      restored = restored.slice(0, edit.from) + edit.text + restored.slice(edit.to);
    }
    expect(restored).toBe(head);
  };
  button('Reject').click();
  assertWorkingReview('reject');
  for (const action of ['accept', 'reject'] as const) {
    receive({ type: 'changesReviewAll', action });
    assertWorkingReview(action);
  }
});

it('ignores bulk review when HEAD matches current or is unavailable', async () => {
  const { receive } = await open();
  for (const head of [markdown, undefined]) {
    vi.mocked(onChangesBase).mock.calls[0][0]({ type: 'changesBase', source: 'branch', baseId: 8,
      text: base, head, sources: [], label: 'Branch · main' });
    receive({ type: 'changesReviewAll', action: 'accept' });
    receive({ type: 'changesReviewAll', action: 'reject' });
    expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'changesReview' }));
  }
});

it('counts and navigates a committed blank-line edit without offering review', async () => {
  const { receive, button } = await open();
  vi.mocked(onChangesBase).mock.calls[0][0]({ type: 'changesBase', source: 'branch', baseId: 8,
    text: 'new first\n\n\nnew last', head: markdown, sources: [], label: 'Branch · main' });
  expect(post).toHaveBeenLastCalledWith({ type: 'changesStatus', current: 0, total: 1 });
  expect(vi.mocked(onChangesNavigate).mock.calls[0][0](1)).toBe(true);
  expect(button('Accept')).toBeUndefined();
  expect(button('Reject')).toBeUndefined();
  receive({ type: 'changesReviewAll', action: 'accept' });
  expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'changesReview' }));
});

it('reviews a path absent from HEAD as a two-way addition with an empty base', async () => {
  const { receive } = await open();
  vi.mocked(onChangesBase).mock.calls[0][0]({ type: 'changesBase', source: 'branch', baseId: 8,
    text: 'a file deleted on the branch', head: null, sources: [], label: 'Branch · main' });
  receive({ type: 'changesReviewAll', action: 'reject' });
  expect(post).toHaveBeenLastCalledWith(expect.objectContaining({
    type: 'changesReview', ranges: [{ baseFrom: 0, baseTo: 0, from: 0, to: markdown.replaceAll('\r\n', '\n').length }],
  }));
});
