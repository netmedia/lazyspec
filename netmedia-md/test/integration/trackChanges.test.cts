// Real Word View coverage for index comparisons, unsaved staging and an undoable bulk rejection.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

async function waitFor(predicate: () => boolean, message: () => string) {
  const deadline = Date.now() + 12_000;
  while (!predicate() && Date.now() < deadline) await new Promise(r => setTimeout(r, 100));
  assert.ok(predicate(), message());
}

describe('Word view track changes', () => {
  it('reviews against the index, stages unsaved text, and rejects all changes in one document edit', async function () {
    this.timeout(40_000);
    const parent = process.env.NETMEDIA_REVIEW_TMP || os.tmpdir();
    fs.mkdirSync(parent, { recursive: true });
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(parent, 'netmedia-md-changes-')));
    const uri = vscode.Uri.file(path.join(tmp, 'tracked.md'));
    const before = 'The original paragraph has some words.\n\n## Removed heading\n\n- First item\n- Second item\n';
    const current = 'The revised paragraph has some words.\n\n- First item\n- Second item\n\nA new paragraph at the end.\n';
    const settings = vscode.workspace.getConfiguration('mdEditor.trackChanges');
    const target = vscode.ConfigurationTarget.Global;
    const previousEnabled = settings.inspect('enabled')?.globalValue;
    const previousSource = settings.inspect('source')?.globalValue;
    const git = (...args: string[]) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' });
    try {
      git('init', '-q');
      fs.writeFileSync(uri.fsPath, before);
      git('add', '--', 'tracked.md');
      fs.writeFileSync(uri.fsPath, current);
      const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
      await settings.update('source', undefined, target);
      await settings.update('enabled', undefined, target);
      assert.equal(settings.get('enabled'), true);
      const doc = await vscode.workspace.openTextDocument(uri);
      const version = doc.version;
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
      await waitFor(() => (api._test.lastChangesStatus(uri)?.total ?? 0) >= 3,
        () => 'Expected at least three changes; received ' + JSON.stringify(api._test.lastChangesStatus(uri)) +
          '; base: ' + JSON.stringify(api._test.lastChangesBase(uri)));
      const base = api._test.lastChangesBase(uri);
      assert.equal(base?.source, 'staged');
      assert.equal(base?.text, before);
      const verifyUnedited = () => {
        assert.equal(doc.isDirty, false);
        assert.equal(doc.version, version);
        assert.equal(doc.getText(), current);
        assert.equal(fs.readFileSync(uri.fsPath, 'utf8'), current);
      };
      await new Promise(r => setTimeout(r, 1000));
      verifyUnedited();
      await vscode.commands.executeCommand('mdEditor.changes.hide');
      await waitFor(() => api._test.lastChangesStatus(uri)?.total === 0,
        () => 'Expected cleared changes; received ' + JSON.stringify(api._test.lastChangesStatus(uri)));
      await new Promise(r => setTimeout(r, 1000));
      verifyUnedited();
      await vscode.commands.executeCommand('mdEditor.changes.show');
      await waitFor(() => (api._test.lastChangesStatus(uri)?.total ?? 0) >= 3,
        () => 'Expected changes to reappear; received ' + JSON.stringify(api._test.lastChangesStatus(uri)));
      verifyUnedited();
      const edit = new vscode.WorkspaceEdit();
      edit.insert(uri, doc.positionAt(current.length), 'Unsaved addition.');
      assert.ok(await vscode.workspace.applyEdit(edit));
      const unsaved = doc.getText(), unsavedVersion = doc.version;
      await waitFor(() => api._test.lastPosted(uri, 'update')?.markdown === unsaved, () => 'Unsaved document was not sent to Word View');
      await vscode.commands.executeCommand('mdEditor.changes.acceptAll');
      await waitFor(() => api._test.lastChangesBase(uri)?.text === unsaved &&
        api._test.lastChangesStatus(uri)?.total === 0, () => 'Accept All result ' + JSON.stringify({
          base: api._test.lastChangesBase(uri)?.text, status: api._test.lastChangesStatus(uri), index: git('show', ':tracked.md').toString('utf8'),
          last: api._test.postedTypes(uri).slice(-8),
        }));
      assert.equal(git('show', ':tracked.md').toString('utf8'), unsaved);
      assert.equal(doc.version, unsavedVersion);
      assert.equal(fs.readFileSync(uri.fsPath, 'utf8'), current);

      const next = new vscode.WorkspaceEdit();
      next.insert(uri, doc.positionAt(0), 'First edit.\n\n');
      next.insert(uri, doc.positionAt(unsaved.length), '\n\nLast edit.');
      assert.ok(await vscode.workspace.applyEdit(next));
      await waitFor(() => (api._test.lastChangesStatus(uri)?.total ?? 0) >= 2, () => 'Both new changes should be visible');
      const changedVersion = doc.version;
      await vscode.commands.executeCommand('mdEditor.changes.rejectAll');
      await waitFor(() => doc.getText() === unsaved, () => 'Reject All did not restore the accepted index text');
      assert.equal(doc.version, changedVersion + 1);
      assert.equal(fs.readFileSync(uri.fsPath, 'utf8'), current);
    } finally {
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await settings.update('enabled', previousEnabled, target);
      await settings.update('source', previousSource, target);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
