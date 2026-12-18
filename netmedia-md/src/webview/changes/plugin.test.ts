// Track-change widgets and author annotations stay outside the serialized document.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { extensions } from '../markdown/schema';
import { composeBody, parse, sourceMap } from '../markdown/markdown';
import { computeChanges } from './diff';
import { changesKey, showChanges, TrackChanges } from './plugin';
import { authorFor, mountChangeCard } from './card';
import { fragmentMarkdown, richHtml } from '../pageActions';

vi.mock('../bridge', () => ({ post: vi.fn() }));

const editors: Editor[] = [];
afterEach(() => { for (const editor of editors.splice(0)) editor.destroy(); });

describe('track changes decorations', () => {
  it('shows deleted content without affecting the serialized source', () => {
    const current = 'First paragraph.\n\nLast paragraph.\n';
    const base = 'First paragraph.\n\nRemoved paragraph.\n\nLast paragraph.\n';
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    editors.push(editor);
    const map = sourceMap(current, editor.state.doc);
    const { changes } = computeChanges(editor.state.doc, base, current);
    showChanges(editor, changes, undefined, () => {});
    expect(changesKey.getState(editor.state)?.find().length).toBeGreaterThan(0);
    expect(editor.view.dom.querySelector('.md-change-deletion')?.textContent).toContain('Removed paragraph.');
    expect(composeBody(editor.state.doc, map).text).toBe(current);
  });

  it('marks individual branch insertions and removals alongside working text', () => {
    const current = 'New and fresh.';
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    editors.push(editor);
    const { changes } = computeChanges(editor.state.doc, 'Old and stale.', current);
    const change = changes[0];
    change.inserted[0].origin = 'branch';
    change.removed[0].origin = 'branch';
    showChanges(editor, changes, undefined, () => {});
    const dom = editor.view.dom;
    expect(dom.querySelector('.md-change-inserted.md-change-branch')?.textContent?.trim()).toBe('New');
    expect(dom.querySelector('.md-change-removed.md-change-branch, .md-change-removed-word.md-change-branch .md-change-removed')?.textContent?.trim()).toBe('Old');
    expect(dom.querySelector('.md-change-inserted:not(.md-change-branch)')?.textContent?.trim()).toBe('fresh');
    const removed = Array.from(dom.querySelectorAll<HTMLElement>('.md-change-removed'));
    expect(removed.map(node => node.textContent)).toEqual(['Old', 'stale']);
    for (const node of removed) {
      expect(node.classList.contains('md-from-git')).toBe(true);
      expect(node.title).toBe('From Git · read-only');
      expect(node.getAttribute('aria-description')).toBe(node.title);
      expect(node.closest('[contenteditable="false"]')).toBeTruthy();
    }
    expect(dom.querySelector('.md-change-inserted.md-from-git')).toBeNull();
    showChanges(editor, changes, undefined, () => {}, current, false);
    expect(dom.querySelector('.md-from-git')).toBeNull();
  });

  it('shows committed blocks and a read-only card with blame', () => {
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse('Keep.') });
    editors.push(editor);
    const { changes } = computeChanges(editor.state.doc, 'Keep.\n\nOld block.', 'Keep.');
    const change = changes[0];
    change.origin = 'branch';
    showChanges(editor, [change], change.id, () => {});
    const block = editor.view.dom.querySelector<HTMLElement>('.md-change-deletion.md-change-branch.md-from-git');
    expect(block?.textContent).toBe('Old block.');
    expect(block?.title).toBe('From Git · read-only');
    const author = { line: 3, commit: 'abc1234', author: 'Ana', date: '2026-11-01', summary: 'Update' };
    const card = mountChangeCard(editor, change, 0, 1, author, 'Branch · main', () => {}, { run: vi.fn() });
    try {
      expect(card.textContent).toContain('Committed on the branch · Ana · abc1234');
      expect(card.textContent).toContain('2026-11-01 · Update');
      expect([...card.querySelectorAll('button')].some(button => ['Accept', 'Reject'].includes(button.textContent ?? ''))).toBe(false);
    } finally { card.remove(); }
  });

  it.each([
    { previousValue: 'old target', currentValue: undefined },
    { previousValue: undefined, currentValue: 'new target' },
  ])('shows the committed side of a mixed metadata change', ({ previousValue, currentValue }) => {
    const card = mountChangeCard(undefined, {
      id: 1, kind: 'changed', detail: 'link', from: 1, to: 5, lines: { from: 1, to: 1 },
      inserted: [], removed: [], origin: 'branch', previousValue, currentValue,
    }, 0, 1, undefined, 'Branch · main', () => {});
    try {
      expect(card.querySelector('.md-change-removed')?.textContent).toBe(previousValue);
      expect(card.querySelector('.md-change-inserted')?.textContent).toBe(currentValue);
      expect(card.querySelector<HTMLElement>('.md-change-removed.md-from-git')?.title).toBe(previousValue ? 'From Git · read-only' : undefined);
      expect(card.querySelector('.md-change-inserted.md-from-git')).toBeNull();
      expect(card.textContent).not.toContain('→');
    } finally { card.remove(); }
  });

  it('keeps the deleted table structural and maps decorations across subsequent edits', () => {
    const current = 'First paragraph.\n\nLast paragraph.';
    const base = 'First paragraph.\n\n| Key | Value |\n| --- | --- |\n| A | 5 |\n\nLast paragraph.';
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    editors.push(editor);
    const { changes } = computeChanges(editor.state.doc, base, current);
    showChanges(editor, changes, undefined, () => {});
    expect(editor.view.dom.querySelector('.md-change-deletion table td')?.textContent).toBe('A');
    const before = changesKey.getState(editor.state)?.find()[0].from;
    editor.view.dispatch(editor.state.tr.insertText('New ', 1));
    const after = changesKey.getState(editor.state)?.find()[0].from;
    expect(after).toBe(before! + 4);
    expect(editor.view.dom.querySelector('.md-change-deletion table td')?.textContent).toBe('A');
  });

  it('always displays every removed block in order, without truncating sections', () => {
    const current = 'Start here.\n\nEnd here.';
    const section = [
      '## Deleted section', 'Removed paragraph.', '1. Old first item\n2. Old second item',
      '| Key | Value |\n| --- | --- |\n| A | Old table cell |',
      '```ts\nconst oldCode = 42;\n```', '![Old image](old.png)',
      ...Array.from({ length: 50 }, (_, i) => 'Removed section paragraph ' + i),
    ];
    const base = ['Start here.', ...section, 'End here.'].join('\n\n');
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    editors.push(editor);
    const { changes } = computeChanges(editor.state.doc, base, current);
    const select = vi.fn();
    const doc = editor.state.doc;
    for (const selected of [undefined, changes.at(-1)?.id]) {
      showChanges(editor, changes, selected, select);
      const dom = editor.view.dom;
      const history = Array.from(dom.querySelectorAll('.md-change-deletion'));
      expect(history).toHaveLength(changes.filter(change => change.kind === 'removed').length);
      expect(dom.querySelector('.md-change-deletion button')).toBeNull();
      expect(history.every(widget => widget.getAttribute('contenteditable') === 'false')).toBe(true);
      expect(dom.querySelector('.md-change-deletion h2')?.textContent).toBe('Deleted section');
      expect(Array.from(dom.querySelectorAll('.md-change-deletion ol > li'), item => item.textContent)).toEqual(['Old first item', 'Old second item']);
      expect(dom.querySelector('.md-change-deletion table td:last-child')?.textContent).toBe('Old table cell');
      expect(dom.querySelector('.md-change-deletion pre code')?.textContent).toContain('const oldCode = 42;');
      expect(dom.querySelector('.md-change-deletion img')?.getAttribute('alt')).toBe('Old image');
      expect(history.at(-1)?.textContent).toContain('Removed section paragraph 49');
      expect(dom.firstElementChild?.textContent).toBe('Start here.');
      expect(dom.lastElementChild?.textContent).toBe('End here.');
      expect(editor.state.doc).toBe(doc);
      expect(composeBody(doc, sourceMap(current, doc)).text).toBe(current);
    }
    expect(select).not.toHaveBeenCalled();
  });

  it('places the caret at the live mapped anchor without editing removed text', () => {
    const current = 'Change fresh word here.';
    const base = 'Change stale word here.';
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    editors.push(editor);
    const { changes } = computeChanges(editor.state.doc, base, current);
    const anchor = changes[0].removed[0].at;
    showChanges(editor, changes, undefined, () => {});
    editor.view.dispatch(editor.state.tr.insertText('New ', 1));
    const old = editor.view.dom.querySelector('.md-change-removed')!;
    const before = editor.state.doc;
    const click = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    old.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(editor.state.selection.empty).toBe(true);
    expect(editor.state.selection.head).toBe(anchor + 4);
    expect(editor.state.doc).toBe(before);
    expect(old.getAttribute('contenteditable')).toBe('false');
  });

  it('matches current lines for additions and base lines for deletions', () => {
    const base = 'Keep.\n\nRemove me.\n\nLast.';
    const current = 'Keep.\n\nLast.\n\nAdded.';
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    editors.push(editor);
    const { changes } = computeChanges(editor.state.doc, base, current);
    const authors = {
      added: [{ line: 5, commit: null, author: 'You', date: '', summary: '' }],
      removed: [{ line: 3, commit: 'abc1234', author: 'Ana', date: '2026-11-01', summary: 'Remove old text' }]
    };
    expect(authorFor(changes.find(c => c.kind === 'removed')!, authors)?.author).toBe('Ana');
    expect(authorFor(changes.find(c => c.kind === 'added')!, authors)?.author).toBe('You');
    expect(authorFor(changes[0], undefined)).toBeUndefined();
  });

  it('never puts removed or old text on the clipboard', () => {
    const base = 'Failed jobs are retried every 5 minutes until they succeed.\n\nOld rollout block.\n\n| Key | Value |\n| --- | --- |\n| A | 5 |\n\nEnd.';
    const current = 'Failed jobs are retried with exponential backoff until they succeed.\n\n| Key | Value |\n| --- | --- |\n| A | 8 |\n\nEnd.';
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    editors.push(editor);
    const { changes } = computeChanges(editor.state.doc, base, current);
    showChanges(editor, changes, changes[0].id, () => {});
    const dom = editor.view.dom.textContent ?? '';
    expect(dom).toContain('every 5 minutes'); // the removed words are displayed...
    expect(dom).toContain('Old rollout block.'); // so are non-current removed blocks
    const { doc } = editor.state;
    const para = doc.firstChild!;
    const slices = [doc.slice(0, doc.content.size), doc.slice(0, para.nodeSize)];
    for (const slice of slices) {
      const { dom: out, text } = editor.view.serializeForClipboard(slice);
      const all = out.innerHTML + '\n' + text;
      expect(all).not.toMatch(/every 5 minutes|Old rollout|removed|md-change|data-change/);
      expect(all).not.toMatch(/\b5\b/);
      expect(text).toContain('with exponential backoff');
    }
    const whole = doc.content;
    for (const out of [fragmentMarkdown(whole), richHtml(whole, doc.type.schema)]) {
      expect(out).not.toMatch(/every 5 minutes|Old rollout|\bremoved\b/);
      expect(out).toContain('exponential backoff');
    }
  });
});
