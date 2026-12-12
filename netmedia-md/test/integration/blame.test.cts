// Real Word View receives blame for every source line, even with changes hidden.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

async function waitFor(predicate: () => boolean, message: () => string) {
  const deadline = Date.now() + 15_000;
  while (!predicate() && Date.now() < deadline) await new Promise(r => setTimeout(r, 100));
  assert.ok(predicate(), message());
}

describe('Word view block blame', () => {
  it('blames unchanged and edited paragraphs independently of Show Changes', async function () {
    this.timeout(50_000);
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-blame-')));
    const uri = vscode.Uri.file(path.join(tmp, 'tracked.md'));
    const settings = vscode.workspace.getConfiguration('mdEditor');
    const target = vscode.ConfigurationTarget.Global;
    const previousChanges = settings.inspect('trackChanges.enabled')?.globalValue;
    const previousBlame = settings.inspect('blame.enabled')?.globalValue;
    const git = (...args: string[]) => execFileSync('git', args, { cwd: tmp, stdio: 'pipe' }).toString().trim();
    const commit = (name: string, date: string, subject: string) => {
      git('add', '--', 'tracked.md');
      git('-c', 'user.name=' + name, '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false',
        'commit', '--date=' + date, '-qm', subject);
      return git('rev-parse', 'HEAD');
    };
    try {
      git('init', '-q');
      fs.writeFileSync(uri.fsPath, 'First paragraph.\n\nSecond paragraph.\n');
      const first = commit('Ana', '2025-01-01T12:00:00Z', 'Add paragraphs');
      const current = 'First paragraph.\n\nRevised paragraph.\n';
      fs.writeFileSync(uri.fsPath, current);
      const second = commit('Bob', '2025-02-01T12:00:00Z', 'Revise second paragraph');
      const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
      await settings.update('trackChanges.enabled', false, target);
      await settings.update('blame.enabled', true, target);
      const doc = await vscode.workspace.openTextDocument(uri);
      const version = doc.version;
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
      const lines = () => api._test.lastBlame(uri)?.lines;
      await waitFor(() => lines()?.length === 3, () => 'Expected complete blame: ' + JSON.stringify(lines()));
      assert.deepEqual(lines()?.map(l => l.commit), [first, first, second]);
      assert.deepEqual(lines()?.map(l => l.author), ['Ana', 'Ana', 'Bob']);
      assert.equal(lines()?.[2].date, '2025-02-01T12:00:00.000Z');
      assert.equal(lines()?.[2].summary, 'Revise second paragraph');
      assert.equal(doc.version, version);
      assert.equal(doc.isDirty, false);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(uri, new vscode.Range(2, 0, 2, 'Revised'.length), 'Edited');
      assert.ok(await vscode.workspace.applyEdit(edit));
      await waitFor(() => lines()?.[2].commit === null, () => 'Expected uncommitted blame: ' + JSON.stringify(lines()));
      assert.equal(lines()?.[2].author, 'You');
      assert.equal(lines()?.[0].commit, first);
      await doc.save();
      const third = commit('Cara', '2025-03-01T12:00:00Z', 'Commit edited paragraph');
      await waitFor(() => lines()?.[2].commit === third,
        () => 'Expected refreshed blame after Git state change: ' + JSON.stringify(lines()));
      assert.equal(lines()?.[2].author, 'Cara');
      await settings.update('blame.enabled', false, target);
      await waitFor(() => lines()?.length === 0, () => 'Expected cleared blame: ' + JSON.stringify(lines()));
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await settings.update('trackChanges.enabled', previousChanges, target);
      await settings.update('blame.enabled', previousBlame, target);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
