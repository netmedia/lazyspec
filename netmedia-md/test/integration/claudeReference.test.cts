// Real Word View selection → command → host clipboard, preserving the source document.
import assert from 'node:assert/strict';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

describe('Word View Claude reference', () => {
  it('copies three paragraphs via the command and the platform shortcut, and the caret block', async function () {
    this.timeout(30_000);
    const root = vscode.workspace.workspaceFolders![0].uri;
    const uri = vscode.Uri.joinPath(root, 'claude-reference-test.md');
    const paragraphs = ['First paragraph.', 'Second paragraph.', 'Third paragraph.'];
    const source = paragraphs.join('\r\n\r\n') + '\r\n';
    const previous = await vscode.env.clipboard.readText();
    const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    const until = async (predicate: () => Promise<boolean> | boolean) => {
      const deadline = Date.now() + 10_000;
      while (!await predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
      assert.ok(await predicate());
    };
    try {
      await vscode.workspace.fs.writeFile(uri, Buffer.from(source));
      const document = await vscode.workspace.openTextDocument(uri);
      const version = document.version;
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
      await until(() => !!api._test.lastPosted(uri, 'update'));
      const from = 3, to = paragraphs[0].length + paragraphs[1].length + 9;
      const expected = '@claude-reference-test.md#L1-L5';
      await vscode.env.clipboard.writeText('');
      await api._test.selectText(uri, from, to);
      await vscode.commands.executeCommand('mdEditor.copyClaudeReference');
      await until(async () => await vscode.env.clipboard.readText() === expected);
      await vscode.env.clipboard.writeText('');
      await api._test.selectText(uri, from, to, true);
      await until(async () => await vscode.env.clipboard.readText() === expected);
      await api._test.selectText(uri, 2, 2);
      await vscode.commands.executeCommand('mdEditor.copyClaudeReference');
      await until(async () => await vscode.env.clipboard.readText() === '@claude-reference-test.md#L1');
      assert.equal(document.version, version);
      assert.equal(document.getText(), source);
      assert.equal(document.isDirty, false);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.env.clipboard.writeText(previous);
      await vscode.workspace.fs.delete(uri);
    }
  });
});
