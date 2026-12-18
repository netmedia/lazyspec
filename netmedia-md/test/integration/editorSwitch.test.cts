// Verify native Markdown tab replacement and preference handling in the extension host.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

const word = 'mdEditor.word';
const original = '# Title\n\nFirst paragraph.\n\nSecond paragraph.\n';
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const target = vscode.ConfigurationTarget.Global; // The runner uses a throwaway VS Code profile.

async function until<T>(check: () => T | undefined | false, description: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const result = check();
    if (result) return result;
    await delay(50);
  }
  assert.fail('Timed out waiting for ' + description);
}

describe('Markdown editor switching', () => {
  let api: TestApi;
  let uri: vscode.Uri;
  let tmp: string;
  let restore: () => Promise<void>;
  const active = () => vscode.window.tabGroups.activeTabGroup.activeTab;
  const isVisual = (tab?: vscode.Tab) => tab?.input instanceof vscode.TabInputCustom && tab.input.viewType === word;
  const matchingTabs = () => vscode.window.tabGroups.all.flatMap(group => group.tabs).filter(({ input }) =>
    (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) && input.uri.toString() === uri.toString());

  before(async () => { api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate(); });
  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-switch-')));
    uri = vscode.Uri.file(path.join(tmp, 'switch.md'));
    fs.writeFileSync(uri.fsPath, original);
    const md = vscode.workspace.getConfiguration('mdEditor');
    const files = vscode.workspace.getConfiguration('files');
    const workbench = vscode.workspace.getConfiguration('workbench');
    const previousOpen = md.inspect<boolean>('openByDefault')?.globalValue;
    const previousSave = files.inspect<string>('autoSave')?.globalValue;
    const previousEditors = workbench.inspect<Record<string, string>>('editorAssociations')?.globalValue;
    restore = async () => {
      await md.update('openByDefault', previousOpen, target);
      await workbench.update('editorAssociations', previousEditors, target);
      await files.update('autoSave', previousSave, target);
    };
    await workbench.update('editorAssociations', { ...previousEditors, '*.md': word }, target);
    await md.update('openByDefault', true, target);
    await files.update('autoSave', 'off', target);
  });
  afterEach(async () => {
    try {
      if (vscode.workspace.textDocuments.some(doc => doc.uri.toString() === uri.toString() && doc.isDirty)) {
        await vscode.commands.executeCommand('workbench.action.files.revert');
      }
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    } finally {
      await restore();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  async function openVisual() {
    await vscode.commands.executeCommand('vscode.openWith', uri, word, { preview: false });
    return until(() => api._test.lastPosted(uri, 'update'), 'visual editor ready');
  }

  it('keeps a native pinned Reopen Editor With choice until its last text tab closes', async () => {
    await openVisual();
    const column = active()?.group.viewColumn;
    const commands = await vscode.commands.getCommands(true);
    if (commands.includes('workbench.action.reopenTextEditor')) {
      await vscode.commands.executeCommand('workbench.action.reopenTextEditor');
    } else {
      await vscode.commands.executeCommand('reopenActiveEditorWith', 'default');
    }
    await delay(1650);
    assert.ok(active()?.input instanceof vscode.TabInputText);
    assert.equal(active()?.isPreview, false);
    assert.equal(active()?.group.viewColumn, column);
    assert.equal(matchingTabs().length, 1);
    await vscode.window.tabGroups.close(matchingTabs());
    await vscode.window.showTextDocument(uri, { preview: false });
    await until(() => isVisual(active()), 'visual reopen after the last source tab closes');
  });

  it('honors a workspace Text Editor association while openByDefault is enabled', async () => {
    const workbench = vscode.workspace.getConfiguration('workbench');
    const scope = vscode.ConfigurationTarget.Workspace;
    const previous = workbench.inspect<Record<string, string>>('editorAssociations')?.workspaceValue;
    try {
      await workbench.update('editorAssociations', { ...previous, '*.md': 'default', '*.markdown': 'default' }, scope);
      const markdown = vscode.Uri.joinPath(vscode.Uri.file(tmp), 'switch.markdown');
      fs.writeFileSync(markdown.fsPath, original);
      for (const resource of [uri, markdown]) {
        await vscode.window.showTextDocument(resource, { preview: false });
        await delay(1650);
        assert.ok(active()?.input instanceof vscode.TabInputText);
        assert.equal(vscode.workspace.getConfiguration('workbench').get<Record<string, string>>('editorAssociations')?.['*' + path.extname(resource.fsPath)], 'default');
      }
    } finally {
      await workbench.update('editorAssociations', previous, scope);
    }
  });

  it('reopens an extension-opened text tab while the same visual tab remains, at the requested line', async () => {
    await openVisual();
    const visual = active();
    const at = new vscode.Position(4, 0);
    await vscode.window.showTextDocument(uri, { preview: false, selection: new vscode.Range(at, at) });
    await until(() => active() === visual && matchingTabs().length === 1, 'source replaced by the original visual tab');
    assert.deepEqual(api._test.lastPosted(uri, 'revealSourceLine'), { type: 'revealSourceLine', line: 4, exact: true });
  });

  it('round trips through the title-bar commands in the same group without duplicate tabs', async () => {
    await openVisual();
    const column = active()?.group.viewColumn;
    await vscode.commands.executeCommand('mdEditor.switchToText');
    const text = await until(() => matchingTabs().length === 1 && vscode.window.activeTextEditor, 'native editor from the visual title-bar command');
    assert.equal(text.viewColumn, column);
    assert.equal(matchingTabs().length, 1);
    text.selection = new vscode.Selection(4, 0, 4, 0);
    await vscode.commands.executeCommand('mdEditor.toggleView');
    await until(() => isVisual(active()) && matchingTabs().length === 1, 'visual replacement');
    assert.equal(active()?.group.viewColumn, column);
    assert.ok(isVisual(active()));
    assert.equal(matchingTabs().length, 1);
    assert.deepEqual(await until(() => api._test.lastPosted(uri, 'revealSourceLine'), 'restored source line'),
      { type: 'revealSourceLine', line: 4, exact: true });
  });

  it('applies queued visual edits before replacing a dirty tab and carries them back without saving', async () => {
    const initial = await openVisual();
    const doc = await vscode.workspace.openTextDocument(uri);
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(0, 7), ' draft');
    assert.ok(await vscode.workspace.applyEdit(edit));
    assert.ok(doc.isDirty);
    const version = doc.version;
    assert.ok(version > initial.version);
    const pending = doc.getText().replace('Second paragraph.', 'Pending keyboard edit.');
    const writing = api._test.simulateWebviewMessage(uri, { type: 'edit', markdown: pending, baseVersion: version, revision: 1 });
    const switching = api._test.simulateWebviewMessage(uri, { type: 'switchToText', line: 4, revision: 1 });
    await Promise.all([writing, switching]);
    const text = await until(() => vscode.window.activeTextEditor, 'dirty native editor');
    assert.equal(text.selection.active.line, 4);
    assert.ok(text.document.isDirty);
    assert.equal(text.document.getText(), pending);
    assert.equal(matchingTabs().length, 1);
    await vscode.commands.executeCommand('mdEditor.toggleView');
    assert.ok(isVisual(active()));
    assert.ok(doc.isDirty);
    assert.equal(doc.getText(), pending);
    assert.equal(matchingTabs().length, 1);
    assert.equal(fs.readFileSync(uri.fsPath, 'utf8'), original);
  });
});
