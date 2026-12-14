// @vitest-environment node
// Suggestion review, sidecar history and undo from annotation commands.
import { api, root, base, sidebar, uri, context, project, mark, author, metadata } from './bookmarksTestFixture';
import type { TextDocument } from 'vscode';
import { expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ghostSourceHash } from '../shared/ghostSource';
import type { HostMessage } from '../protocol';
import { createBookmarks } from './bookmarks';

async function suggestionFixture(initial: string) {
  const filename = path.join(root, 'suggest.md');
  await fs.writeFile(filename, initial);
  let text = initial, version = 1;
  const document = { uri: uri(filename), eol: initial.includes('\r\n') ? 2 : 1, get version() { return version; }, getText: () => text,
    positionAt: (offset: number) => offset } as unknown as TextDocument;
  api.document.mockResolvedValue(document);
  const set = (next: string) => {
    text = next;
    version++;
    api.changed({ document, contentChanges: [{}] });
  };
  const views: HostMessage[] = [];
  const view = createBookmarks(context(), base, author)(document, message => views.push(message), () => true);
  await view.start();
  api.apply.mockImplementation(({ edits }: { edits: { range: { from: number; to: number }; text: string }[] }) => {
    let next = text;
    for (const { range, text } of [...edits].reverse()) next = next.slice(0, range.from) + text + next.slice(range.to);
    set(next);
    return true;
  });
  const state = () => views.filter(m => m.type === 'bookmarksState').at(-1)!;
  const add = (id: string, original: string, proposed: string) => {
    const from = text.indexOf(original), to = from + original.length;
    return view.receive({ type: 'suggestionSave', id, revision: state().revision, proposed, reason: 'Approved.',
      target: { from, to, original, sourceHash: ghostSourceHash(text) } });
  };
  const action = (id: string, action: 'preview' | 'apply' | 'discard' | 'undo') => view.receive({
    type: 'suggestionAction', id, action, revision: state().revision, sourceHash: ghostSourceHash(text),
  });
  return { filename, document, view, views, state, add, action, set };
}

it('stores a proposal, previews without editing, discards with undo, and applies one native edit with history', async () => {
  const text = '# Title\r\n\r\nThe **old** price.\r\n';
  const f = await suggestionFixture(text);
  await f.add('price', '**old**', '_new_');
  const sidecar = (await sidebar.sidecar(uri(f.filename), 'price'))!.fsPath;
  expect(metadata(await fs.readFile(sidecar, 'utf8'))).toMatchObject({
    original: '**old**', type: 'suggestion', motivation: 'editing', author: await author(), status: 'open',
    anchor: { type: 'TextQuoteSelector', exact: '**old**' },
  });
  api.open.mockImplementationOnce((command, left, right, title) => {
    expect([command, left, title]).toEqual(['vscode.diff', f.document.uri, 'suggest.md ↔ suggestion: **old**']);
    expect(api.content(right)).toBe(text.replace('**old**', '_new_'));
  });
  await f.action('price', 'preview');
  await f.action('price', 'discard');
  expect(f.state().anchors).toEqual([]);
  expect(f.views).toContainEqual({ type: 'suggestionDiscarded', id: 'price' });
  expect(metadata(await fs.readFile(sidecar, 'utf8')).status).toBe('discarded');
  await f.action('price', 'undo');
  expect(f.state().anchors).toHaveLength(1);
  api.info.mockImplementationOnce(async () => {
    expect(metadata(await fs.readFile(sidecar, 'utf8')).status).toBe('discarded');
    return 'Undo';
  });
  await sidebar.reviewSuggestion(f.document.uri, 'price', 'discard');
  expect(api.info).toHaveBeenCalledWith('Suggestion discarded', 'Undo');
  expect(f.state().anchors).toHaveLength(1);
  expect(f.document.getText()).toBe(text);
  expect(api.apply).not.toHaveBeenCalled();
  await f.action('price', 'apply');
  expect(api.apply).toHaveBeenCalledOnce();
  expect(f.document.getText()).toBe(text.replace('**old**', '_new_'));
  expect(await fs.readFile(f.filename, 'utf8')).toBe(text);
  expect(metadata(await fs.readFile(sidecar, 'utf8')).status).toBe('applied');
  expect(f.state().anchors).toEqual([]);
});

it('picks up Claude sidecars live, marks stale, and rejects an edit made after the stale preview', async () => {
  const f = await suggestionFixture('The annual old price.\n');
  const store = project();
  await store.ready;
  await fs.writeFile(path.join(store.dir, 'claude.md'), '---\nfile: suggest.md\nid: claude\ntype: suggestion\nanchor: { type: TextQuoteSelector, exact: old }\nauthor: Claude\n---\n## Proposed\n\nnew\n');
  await vi.waitFor(() => expect(f.state().anchors).toMatchObject([{ id: 'claude', suggestion: { author: 'Claude', stale: false } }]), { timeout: 3500 });
  f.set('The annual amended price.\n');
  await vi.waitFor(() => expect(f.state().anchors[0]?.suggestion?.stale).toBe(true));
  expect(sidebar.files()[0].anchors[0].suggestion?.stale).toBe(true);
  api.warning.mockResolvedValueOnce(undefined);
  await sidebar.reviewSuggestion(f.document.uri, 'claude', 'apply');
  expect(api.open).toHaveBeenCalledWith('vscode.diff', expect.anything(), expect.anything(), expect.any(String), expect.anything());
  expect(api.apply).not.toHaveBeenCalled();
  api.warning.mockImplementationOnce(() => { f.set('The annual revised price.\n'); return 'Apply Anyway'; });
  await f.action('claude', 'apply');
  expect(api.apply).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(f.state().sourceHash).toBe(ghostSourceHash(f.document.getText())));
  api.warning.mockResolvedValueOnce('Apply Anyway');
  await f.action('claude', 'apply');
  expect(f.document.getText()).toBe('The annual new price.\n');
  expect(metadata(await fs.readFile(path.join(store.dir, 'claude.md'), 'utf8')).status).toBe('applied');
});

it('removes an annotation from the sidebar and restores its sidecar on Undo', async () => {
  const f = await suggestionFixture('# Pricing\n');
  const annotation = { ...mark('comment'), type: 'comment' as const, note: 'Check the currency' };
  await f.view.receive({ type: 'annotationPut', revision: f.state().revision, anchor: annotation });
  const filename = (await sidebar.sidecar(f.document.uri, annotation.id))!.fsPath;
  api.info.mockImplementationOnce(async () => {
    expect(f.state().anchors).toEqual([]);
    await expect(fs.stat(filename)).rejects.toMatchObject({ code: 'ENOENT' });
    return 'Undo';
  });
  await sidebar.remove(f.document.uri, annotation.id);
  expect(api.info).toHaveBeenCalledWith('Annotation removed', 'Undo');
  expect(f.state().anchors).toMatchObject([annotation]);
  expect(await fs.readFile(filename, 'utf8')).toContain(annotation.note);
});

it('applies filtered suggestions in source order using a single WorkspaceEdit and counts stale items', async () => {
  const f = await suggestionFixture('A first line.\n\nA second line.\n\nA third line.\n');
  await f.add('third', 'third', '3');
  await f.add('first', 'first', '1');
  await f.add('second', 'second', '2');
  f.set('A first line.\n\nA middle line.\n\nA third line.\n');
  api.pick.mockImplementationOnce(choices => choices.find((item: { author?: string }) => item.author === 'Ada <ada@example.org>'));
  await f.view.receive({ type: 'suggestionApplyAll', sourceHash: ghostSourceHash(f.document.getText()) });
  expect(api.apply).toHaveBeenCalledOnce();
  expect(api.apply.mock.lastCall?.[0].edits.map((edit: { text: string }) => edit.text)).toEqual(['1', '3']);
  expect(f.document.getText()).toBe('A 1 line.\n\nA middle line.\n\nA 3 line.\n');
  expect(api.info).toHaveBeenCalledWith('Applied 2 · Skipped 1 stale, 0 overlapping');
});
