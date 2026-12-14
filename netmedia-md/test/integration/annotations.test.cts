// Exercise annotation commands and sidecar persistence through a real custom editor.
import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

async function waitFor<T>(get: () => T | undefined, what: string): Promise<T> {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const value = get();
    if (value !== undefined) return value;
    await delay(50);
  }
  throw Error('Timed out waiting for ' + what);
}

describe('Personal annotations', () => {
  it('creates a bookmark in Word View and reloads a named comment without changing the source', async () => {
    const api: TestApi = await vscode.extensions.getExtension('netmedia.md')!.activate();
    const uri = vscode.Uri.file(path.resolve(__dirname, '../fixtures/integration/unnormalized.md'));
    const bytes = await vscode.workspace.fs.readFile(uri);
    const open = () => vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    const snapshot = () => api._test.lastPosted(uri, 'bookmarksState');
    await open();
    await waitFor(snapshot, 'annotation storage');
    await vscode.commands.executeCommand('mdEditor.toggleBookmark');
    const bookmark = await waitFor(() => snapshot()?.anchors[0], 'Toggle Bookmark in the webview');
    assert.equal(bookmark.type, 'bookmark');
    await api._test.simulateWebviewMessage(uri, { type: 'annotationPut', revision: snapshot()!.revision,
      anchor: { ...bookmark, type: 'comment', name: 'Check pricing', note: 'Compare the annual rate.' } });
    await waitFor(() => snapshot()?.anchors.find(a => a.name === 'Check pricing'), 'renamed comment');
    await vscode.commands.executeCommand('mdEditor.nextBookmark');
    assert.equal(api._test.lastPosted(uri, 'bookmarkCommand')?.action, 'next');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await open();
    const comment = await waitFor(() => snapshot()?.anchors.find(a => a.id === bookmark.id), 'reopened annotation');
    assert.equal(comment.name, 'Check pricing');
    assert.equal(comment.note, 'Compare the annual rate.');
    assert.equal(comment.type, 'comment');
    assert.equal((await vscode.workspace.openTextDocument(uri)).isDirty, false);
    assert.deepEqual(await vscode.workspace.fs.readFile(uri), bytes);
  });

  it('imports a TODO bug and jumps from an untitled report through the VS Code URI handler', async () => {
    const api: TestApi = await vscode.extensions.getExtension('netmedia.md')!.activate();
    const root = vscode.workspace.workspaceFolders![0].uri;
    const uri = vscode.Uri.joinPath(root, 'annotation-migration.md');
    const folder = vscode.Uri.joinPath(root, '.todo');
    const checklist = vscode.Uri.joinPath(folder, 'bug.md');
    const source = Buffer.from('# Migration\n\nNeeds review.\n');
    const notes = Buffer.from('# Bug\n\n## annotation-migration.md\n- [x] 3 — Check this wording · "Needs review"\n');
    await vscode.workspace.fs.createDirectory(folder);
    await vscode.workspace.fs.writeFile(uri, source);
    await vscode.workspace.fs.writeFile(checklist, notes);
    await vscode.commands.executeCommand('mdEditor.annotations.importTodo');
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    const imported = await waitFor(() => api._test.lastPosted(uri, 'bookmarksState')?.anchors[0], 'imported Bug');
    assert.equal(imported.type, 'bug');
    assert.equal(imported.status, 'resolved');
    assert.equal(imported.quote?.exact, 'Needs review');

    await vscode.commands.executeCommand('mdEditor.annotations.report', uri);
    const report = vscode.window.activeTextEditor?.document;
    assert.equal(report?.isUntitled, true);
    assert.equal(report?.languageId, 'markdown');
    const text = report?.getText() ?? '';
    assert.match(text, /Type\*\* bug · \*\*Status\*\* resolved · \*\*Anchor\*\* attached/);
    const href = /\[Jump to annotation\]\(<([^>]+)>\)/.exec(text)?.[1];
    assert.ok(href);
    await api._test.handleUri(vscode.Uri.parse(href));
    await waitFor(() => api._test.lastPosted(uri, 'bookmarkJump')?.id === imported.id ? true : undefined, 'report link jump');
    assert.deepEqual(await vscode.workspace.fs.readFile(uri), source);
    assert.deepEqual(await vscode.workspace.fs.readFile(checklist), notes);
  });
});
