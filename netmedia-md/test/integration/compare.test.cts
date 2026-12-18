// Real Git SCM routing, preference migration, and rendered comparison actions.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate: () => boolean, description: string) {
  const deadline = Date.now() + 12_000;
  while (!predicate() && Date.now() < deadline) await sleep(100);
  assert.ok(predicate(), description);
}

describe('Git Markdown comparison routing', () => {
  it('routes Git changes by preference, switches from compare, and keeps working files clean', async function () {
    this.timeout(100_000);
    const workbench = vscode.workspace.getConfiguration('workbench');
    if (workbench.inspect('diffEditorAssociations')?.defaultValue === undefined) this.skip();
    const settings = vscode.workspace.getConfiguration('mdEditor');
    const global = vscode.ConfigurationTarget.Global;
    const keys = ['gitChangesOpenIn', 'compare.gitByDefault', 'trackChanges.enabled', 'trackChanges.source'];
    const previous = keys.map(key => settings.inspect(key)?.globalValue);
    const associations = workbench.inspect<Record<string, string>>('editorAssociations')?.globalValue;
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-compare-')));
    const uri = vscode.Uri.file(path.join(tmp, 'tracked.md'));
    const before = '# Git comparison\n\nOld paragraph.\n';
    const current = '# Git comparison\n\nNew paragraph.\n';
    const runGit = (...args: string[]) => execFileSync('git', ['-C', tmp, ...args], { stdio: 'pipe' });
    const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    const active = () => vscode.window.tabGroups.activeTabGroup.activeTab;
    const tabs = () => vscode.window.tabGroups.all.flatMap(group => group.tabs);
    const word = () => {
      const input = active()?.input;
      return input instanceof vscode.TabInputCustom && input.viewType === 'mdEditor.word' && input.uri.toString() === uri.toString();
    };
    const compare = () => active()?.input instanceof vscode.TabInputWebview && !!active()?.label.includes('Word Compare');
    const diff = () => active()?.input instanceof vscode.TabInputTextDiff;
    const closeAll = () => vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const openChange = () => vscode.commands.executeCommand('git.openChange', uri);
    try {
      runGit('init', '-q');
      fs.writeFileSync(uri.fsPath, before);
      runGit('add', '--', 'tracked.md');
      runGit('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Initial');
      fs.writeFileSync(uri.fsPath, current);
      const git = (await vscode.extensions.getExtension('vscode.git')!.activate()).getAPI(1);
      const repo: { status(): Promise<void>; state: { workingTreeChanges: { uri: vscode.Uri }[]; indexChanges: { uri: vscode.Uri }[] } } | null =
        await git.openRepository(vscode.Uri.file(tmp));
      assert.ok(repo);
      await workbench.update('editorAssociations', { ...associations, '*.md': 'mdEditor.word' }, global);
      await until(() => vscode.workspace.getConfiguration('workbench').get<Record<string, string>>('diffEditorAssociations')?.['*.md'] === 'default', 'native diff association');
      await repo.status();
      await until(() => repo.state.workingTreeChanges.some(change => change.uri.fsPath === uri.fsPath), 'working-tree change');
      await settings.update('gitChangesOpenIn', undefined, global);
      await settings.update('compare.gitByDefault', undefined, global);
      await settings.update('trackChanges.enabled', false, global);
      await settings.update('trackChanges.source', 'save', global);
      const doc = await vscode.workspace.openTextDocument(uri);
      const version = doc.version;
      const verifyWord = async (source: 'head' | 'staged', base: string) => {
        await until(word, 'editable Word View');
        await until(() => api._test.lastChangesBase(uri)?.source === source &&
          api._test.lastChangesBase(uri)?.text === base && (api._test.lastChangesStatus(uri)?.total ?? 0) >= 1, 'inline changes against ' + source);
        await until(() => !tabs().some(tab => tab.input instanceof vscode.TabInputTextDiff), 'native diff closed');
        assert.equal(doc.isDirty, false);
        assert.equal(doc.version, version);
        assert.equal(doc.getText(), current);
        assert.equal(fs.readFileSync(uri.fsPath, 'utf8'), current);
        assert.equal(vscode.workspace.getConfiguration('mdEditor').get('trackChanges.enabled'), false, 'global track changes preference unchanged');
      };
      await openChange();
      await verifyWord('staged', before);

      await closeAll();
      await settings.update('gitChangesOpenIn', 'compare', global);
      await openChange();
      await until(compare, 'rendered comparison');
      assert.ok(tabs().some(tab => tab.input instanceof vscode.TabInputTextDiff));
      await api._test.simulateCompareMessage({ type: 'compareOpenDocument' });
      await verifyWord('staged', before);
      assert.equal(vscode.workspace.getConfiguration('mdEditor').inspect('gitChangesOpenIn')?.globalValue, 'document');
      assert.ok(!tabs().some(tab => tab.input instanceof vscode.TabInputWebview && tab.label.includes('Word Compare')));
      await api._test.simulateWebviewMessage(uri, { type: 'changesSwitchCompare' });
      await until(compare, 'switched to side-by-side');
      assert.equal(vscode.workspace.getConfiguration('mdEditor').get('gitChangesOpenIn'), 'compare');
      await api._test.simulateCompareMessage({ type: 'compareOpenDocument' });
      await verifyWord('staged', before);
      assert.equal(vscode.workspace.getConfiguration('mdEditor').get('gitChangesOpenIn'), 'document');
      await vscode.commands.executeCommand('mdEditor.changes.sideBySide');
      await until(compare, 'explicit side-by-side');
      assert.equal(vscode.workspace.getConfiguration('mdEditor').get('gitChangesOpenIn'), 'document');

      await closeAll();
      await sleep(1100); // explicit source-diff suppression window
      await settings.update('gitChangesOpenIn', 'source', global);
      await openChange();
      await until(diff, 'native source diff');
      await sleep(350);
      assert.ok(diff());
      await closeAll();
      await settings.update('gitChangesOpenIn', undefined, global);
      await settings.update('compare.gitByDefault', false, global);
      await openChange();
      await until(diff, 'legacy opt-out keeps native diff');
      await sleep(350);
      assert.ok(diff());

      await closeAll();
      await settings.update('gitChangesOpenIn', 'document', global);
      // Stage a different version without touching the open document.
      fs.writeFileSync(uri.fsPath, '# Git comparison\n\nStaged paragraph.\n');
      runGit('add', '--', 'tracked.md');
      const staged = fs.readFileSync(uri.fsPath, 'utf8');
      fs.writeFileSync(uri.fsPath, current);
      await repo.status();
      await until(() => repo.state.indexChanges.some(change => change.uri.fsPath === uri.fsPath), 'staged change');
      await openChange();
      await until(word, 'working tree with staged changes');
      await until(() => api._test.lastChangesBase(uri)?.source === 'staged' &&
        api._test.lastChangesBase(uri)?.text === staged && (api._test.lastChangesStatus(uri)?.total ?? 0) >= 1, 'inline changes against index');
      assert.equal((await vscode.workspace.openTextDocument(uri)).isDirty, false);
      await closeAll();
      await vscode.commands.executeCommand('vscode.diff', git.toGitUri(uri, 'HEAD'), uri, 'HEAD change', { override: 'default' });
      await until(word, 'HEAD comparison with a working file');
      await until(() => api._test.lastChangesBase(uri)?.source === 'head' &&
        api._test.lastChangesBase(uri)?.text === before, 'explicit HEAD base despite staged changes');
      await closeAll();
      await vscode.commands.executeCommand('vscode.diff', git.toGitUri(uri, 'HEAD'), git.toGitUri(uri, ''), 'Staged change', { override: 'default' });
      await until(word, 'staged change opens in the single view');
      await until(() => api._test.lastChangesBase(uri)?.source === 'head' &&
        api._test.lastChangesBase(uri)?.text === before, 'staged change compares with HEAD');
      await closeAll();
      const commit = execFileSync('git', ['-C', tmp, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
      await vscode.commands.executeCommand('vscode.diff', git.toGitUri(uri, commit), git.toGitUri(uri, commit.slice(0, 12)), 'Two commits', { override: 'default' });
      await until(compare, 'two Git revisions fall back to comparison');
      await api._test.simulateCompareMessage({ type: 'compareOpenDocument' });
      assert.ok(compare(), 'revision-only comparison cannot become an editable document');
      assert.equal(vscode.workspace.getConfiguration('mdEditor').get('gitChangesOpenIn'), 'document');
    } finally {
      await closeAll();
      for (const [i, key] of keys.entries()) await settings.update(key, previous[i], global);
      await workbench.update('editorAssociations', associations, global);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
