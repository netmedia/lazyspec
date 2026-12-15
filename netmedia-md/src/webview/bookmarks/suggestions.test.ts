// Exercise suggestion creation, rendering, clipboard context and review without editor transactions.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import type { HostMessage, WebviewMessage } from '../../protocol';
import { ghostSourceHash } from '../../shared/ghostSource';
import { composeBody, parse, sourceMap, splitFrontmatter } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { sourceProjection } from '../sync';
import { mountBookmarks, suggestEdit } from './bookmarks';

const bridge = vi.hoisted(() => ({ post: vi.fn<(m: WebviewMessage) => void>(), on: vi.fn<(cb: (m: HostMessage) => void) => void>() }));
vi.mock('../bridge', () => ({ post: bridge.post, onHostMessage: bridge.on }));
vi.mock('../sync', () => ({ isApplyingMarkdown: () => false, sourceProjection: vi.fn() }));

it('creates an exact source proposal and shows accessible Markdown review controls without serializing them', async () => {
  vi.useFakeTimers();
  const markdown = '---\r\ntitle: "Pricing"\r\n---\r\n##   Pricing\r\n\r\nThe **old** price.\r\n';
  const { frontmatter, body } = splitFrontmatter(markdown);
  const lf = body.replace(/\r\n/g, '\n'), host = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: host, extensions: extensions(), content: parse(lf) });
  const doc = editor.state.doc;
  const source = sourceMap(lf, doc);
  const projected = composeBody(doc, source);
  const flush = vi.fn();
  vi.mocked(sourceProjection).mockReturnValue({ body: projected.text, starts: projected.starts, prefix: frontmatter.length, crlf: true,
    source: markdown, flush });
  const view = mountBookmarks(editor, vi.fn());
  const post = <T extends WebviewMessage['type']>(type: T) =>
    bridge.post.mock.calls.map(([m]) => m).filter((m): m is Extract<WebviewMessage, { type: T }> => m.type === type).at(-1);
  const send = bridge.on.mock.lastCall![0];
  const click = (parent: Element, label: string) => {
    const button = [...parent.querySelectorAll('button')].find(el => el.textContent === label);
    expect(button).toBeTruthy();
    button!.click();
  };
  try {
    send({ type: 'update', markdown, version: 1 });
    send({ type: 'bookmarksState', revision: 0, anchors: [] });
    await Promise.resolve();
    const paragraph = doc.firstChild!.nodeSize;
    const pos = paragraph + 1 + 'The '.length;
    suggestEdit(editor, pos, pos + 3);
    vi.runAllTimers();
    const editorForm = host.querySelector<HTMLFormElement>('.md-suggestion-editor')!;
    const [proposal, reason] = editorForm.querySelectorAll('textarea');
    expect(proposal.value).toBe('old');
    proposal.value = '**new** <img src=x onerror=alert(1)>';
    reason.value = 'Approved rate';
    editorForm.requestSubmit();
    const submitted = post('suggestionSave')!;
    const from = markdown.indexOf('old');
    expect(submitted).toMatchObject({
      proposed: proposal.value, reason: 'Approved rate', target: { from, to: from + 3, original: 'old', sourceHash: ghostSourceHash(markdown) },
    });
    expect(flush).not.toHaveBeenCalled();
    const anchor = { id: submitted.id, type: 'suggestion' as const, fingerprint: { block: 0, before: null, after: null },
      preview: 'old', index: 0, offset: 0, note: reason.value,
      suggestion: { author: 'Claude', original: 'old', proposed: proposal.value, current: { from, to: from + 3 },
        selector: { type: 'TextQuoteSelector' as const, exact: 'old', prefix: '', suffix: '' }, stale: true } };
    send({ type: 'bookmarksState', revision: 1, sourceHash: ghostSourceHash(markdown), anchors: [anchor] });
    vi.runAllTimers();
    expect(host.querySelector('.md-suggestion-original')?.textContent).toBe('old');
    const card = host.querySelector('.md-suggestion-card')!;
    expect(card.querySelector('strong')?.textContent).toBe('new');
    expect(card.querySelector('img')).toBeNull();
    expect(card.textContent).toContain('Claude');
    expect(card.querySelector('.md-suggestion-stale')?.textContent).toContain('Original text changed');
    click(card, 'Preview');
    expect(post('suggestionAction')).toMatchObject({ action: 'preview', id: submitted.id, revision: 1 });
    click(card, 'Edit');
    vi.runAllTimers();
    expect(host.querySelector<HTMLTextAreaElement>('.md-suggestion-editor textarea')?.value).toBe(proposal.value);
    click(host.querySelector('.md-suggestion-editor')!, 'Cancel');

    editor.commands.setTextSelection({ from: pos, to: pos + 3 });
    send({ type: 'bookmarkCommand', action: 'copyWithNotes' });
    vi.runAllTimers();
    expect(post('copyText')?.text).toContain('"old" → "**new**');
    expect(editor.state.doc).toBe(doc);
    expect(frontmatter + composeBody(doc, source).text.replace(/\n/g, '\r\n')).toBe(markdown);
    expect(editor.can().undo()).toBe(false);
    expect(post('edit')).toBeUndefined();
  } finally { view.dispose(); editor.destroy(); host.remove(); vi.useRealTimers(); }
});
