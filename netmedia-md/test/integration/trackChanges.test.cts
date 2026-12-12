// Integration coverage for automatic Git changes in a real Word View, without editing the document.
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
  it('automatically displays changes since HEAD and clears them when hidden', async function () {
    this.timeout(40_000);
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-changes-')));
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
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Initial');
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
      assert.equal(base?.source, 'head');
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
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await settings.update('enabled', previousEnabled, target);
      await settings.update('source', previousSource, target);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
