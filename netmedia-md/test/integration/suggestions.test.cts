// Verify the real VS Code TextDocument stays unchanged through review and undoes Apply in one step.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

// The test runner compiles these tests as standalone CommonJS modules.
function sourceHash(text: string) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

async function waitFor<T>(read: () => T | undefined, what: string): Promise<T> {
  const end = Date.now() + 10_000;
  do {
    const value = read();
    if (value !== undefined) return value;
    await delay(50);
  } while (Date.now() < end);
  throw Error('Timed out waiting for ' + what);
}

describe('Suggested edits', () => {
  it('creates a sidecar, applies one range and restores the original with one native undo', async () => {
    const api: TestApi = await vscode.extensions.getExtension('netmedia.md')!.activate();
    const root = vscode.workspace.workspaceFolders![0].uri;
    const uri = vscode.Uri.joinPath(root, 'suggestion-' + randomUUID() + '.md');
    const before = '# Prices\r\n\r\nThe **old** price.\r\n';
    await vscode.workspace.fs.writeFile(uri, Buffer.from(before));
    try {
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
      const doc = await vscode.workspace.openTextDocument(uri);
      const state = () => api._test.lastPosted(uri, 'bookmarksState');
      const initial = await waitFor(state, 'the annotation snapshot');
      const original = '**old**';
      const from = before.indexOf(original), id = randomUUID();
      await api._test.simulateWebviewMessage(uri, { type: 'suggestionSave', id, revision: initial.revision,
        proposed: '**new**', target: { from, to: from + original.length, original, sourceHash: sourceHash(before) } });
      const open = await waitFor(() => state()?.anchors.some(a => a.id === id) ? state() : undefined, 'the open suggestion');
      assert.equal(doc.getText(), before);
      assert.equal(doc.isDirty, false);
      await api._test.simulateWebviewMessage(uri, { type: 'suggestionAction', id, revision: open.revision,
        action: 'apply', sourceHash: sourceHash(before) });
      assert.equal(doc.getText(), before.replace('old', 'new'));
      assert.equal(doc.isDirty, true);
      assert.equal(state()?.anchors.some(a => a.id === id), false);
      assert.equal(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(), before);
      await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside });
      await waitFor(() => vscode.window.activeTextEditor?.document === doc ? true : undefined, 'the native editor');
      await vscode.commands.executeCommand('undo');
      await waitFor(() => doc.getText() === before ? true : undefined, 'one native undo');
      assert.equal(doc.isDirty, false);
    } finally {
      await vscode.workspace.fs.delete(uri);
    }
  });
});
