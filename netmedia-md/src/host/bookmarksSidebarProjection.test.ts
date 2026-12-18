// @vitest-environment node
// Project closed and natively edited Markdown through the sidebar while preserving the original row.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import { api, author, base, context, metadata, project, root, sidebar, textDocument } from './bookmarksTestFixture';
import { createBookmarks } from './bookmarks';
import { annotationProjection } from './bookmarksProjection';
import { projectStoredAnchors } from './bookmarksDetached';

const original = 'Discuss the waterfront price.\n\nThe invoice is ready.\n';
const cut = 'The invoice is ready.\n';
async function seed(detached: boolean) {
  const filename = path.join(root, 'pricing.md');
  await fs.writeFile(filename, original);
  const mark = (await annotationProjection(original)).importMark('comment', {
    kind: 'todo', quote: 'waterfront price', file: 'pricing.md', note: 'Keep my comment', resolved: false,
  });
  const doc = textDocument(filename, original);
  const view = createBookmarks(context(), base, author)(doc, vi.fn(), () => true);
  await view.start();
  await view.receive({ type: 'bookmarkPut', anchor: { ...mark, type: 'comment', detached: detached || undefined } });
  view.dispose();
  await sidebar.refresh();
  return { doc, filename, mark };
}

it('persists a reattached closed-file row when the sidebar projects its restored source', async () => {
  const { doc, mark } = await seed(true);
  const projected = await sidebar.projectFile!(sidebar.files()[0], original.length);
  expect(projected.anchors[0]).toMatchObject({ quote: mark.quote, note: mark.note, type: 'comment' });
  expect(projected.anchors[0].detached).toBeUndefined();
  const file = await sidebar.sidecar(doc.uri, mark.id);
  expect(metadata(await fs.readFile(file!.fsPath, 'utf8')).anchor).not.toHaveProperty('detached');
});

it('retains the cut quote and enables reattachment when the list projects unsaved native source', async () => {
  const { filename, mark } = await seed(false);
  const doc = textDocument(filename, cut);
  api.nativeDocuments.push(doc);
  await api.changed({ document: doc, contentChanges: [{}] });
  const projected = await sidebar.projectFile!(sidebar.files()[0], original.length);
  expect(projected.anchors[0]).toMatchObject({ id: mark.id, quote: mark.quote, detached: true, note: mark.note });
  expect(sidebar.files()[0].anchors[0].detached).toBe(true);
  expect(await fs.readFile(filename, 'utf8')).toBe(original);
});

it('drops a superseded projection before updating storage', async () => {
  const store = project();
  await store.ready;
  const filename = path.join(root, 'native.md');
  const mark = (await annotationProjection(original)).importMark('todo', {
    kind: 'todo', file: 'native.md', quote: 'waterfront price', note: 'Keep', resolved: false,
  });
  store.put(filename, mark.id, mark);
  await projectStoredAnchors(cut, filename, store, [mark], true, async () => false);
  expect(store.rows.get(mark.id)?.anchor).toBe(mark);
  await store.flush();
});
