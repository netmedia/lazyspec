// Real Word View selection command: clipboard fallback and quiet Claude composer paste.
import assert from 'node:assert/strict';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

describe('Send selection to AI', () => {
  it('copies the same live source range for clipboard and absent Claude Code', async function () {
    this.timeout(30_000);
    const root = vscode.workspace.workspaceFolders![0].uri;
    const uri = vscode.Uri.joinPath(root, 'ai-selection-test.md');
    const paragraphs = ['First paragraph.', 'Second paragraph.', 'Third paragraph.'];
    const source = paragraphs.join('\r\n\r\n') + '\r\n';
    const previous = await vscode.env.clipboard.readText();
    const config = vscode.workspace.getConfiguration('mdEditor');
    const oldSetting = config.inspect<string>('aiChat')?.globalValue;
    const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    const until = async (predicate: () => Promise<boolean> | boolean) => {
      const deadline = Date.now() + 10_000;
      while (!await predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
      assert.ok(await predicate());
    };
    try {
      const destinations = vscode.extensions.getExtension('anthropic.claude-code') ? ['clipboard'] : ['clipboard', 'claude-code'];
      await vscode.workspace.fs.writeFile(uri, Buffer.from(source));
      const document = await vscode.workspace.openTextDocument(uri);
      const version = document.version;
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
      await until(() => !!api._test.lastPosted(uri, 'update'));
      for (const destination of destinations) {
        await config.update('aiChat', destination, vscode.ConfigurationTarget.Global);
        await until(() => api._test.lastPosted(uri, 'aiChatSetting')?.destination === destination);
        await vscode.env.clipboard.writeText('');
        await api._test.selectText(uri, 3, paragraphs[0].length + paragraphs[1].length + 9);
        await vscode.commands.executeCommand('mdEditor.sendSelectionToAi');
        await until(async () => await vscode.env.clipboard.readText() === '@ai-selection-test.md#L1-L5');
        const expectedMessage = destination === 'clipboard' ? 'Reference copied to clipboard' : 'Claude Code is not installed — reference copied';
        await until(() => api._test.lastPosted(uri, 'aiChatResult')?.message === expectedMessage);
      }
      assert.equal(document.version, version);
      assert.equal(document.getText(), source);
      assert.equal(document.isDirty, false);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await config.update('aiChat', oldSetting, vscode.ConfigurationTarget.Global);
      await vscode.env.clipboard.writeText(previous);
      await vscode.workspace.fs.delete(uri);
    }
  });
  it('pastes into Claude without opening a source tab or changing the document', async function () {
    this.timeout(30_000);
    const claude = vscode.extensions.getExtension('anthropic.claude-code');
    if (!claude) { this.skip(); return; }
    const root = vscode.workspace.workspaceFolders![0].uri;
    const uri = vscode.Uri.joinPath(root, 'ai-native-mention-test.md');
    const paragraphs = ['First paragraph.', 'Second paragraph.', 'Third paragraph.'];
    const source = paragraphs.join('\r\n\r\n') + '\r\n';
    const previous = await vscode.env.clipboard.readText();
    const config = vscode.workspace.getConfiguration('mdEditor');
    const oldSetting = config.inspect<string>('aiChat')?.globalValue;
    const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    const until = async (predicate: () => Promise<boolean> | boolean) => {
      const deadline = Date.now() + 10_000;
      while (!await predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 100));
      assert.ok(await predicate());
    };
    const allTabs = () => vscode.window.tabGroups.all.flatMap(group => group.tabs);
    const calls: string[] = [];
    const sourceTabs: vscode.Tab[] = [];
    const visibleSources: vscode.TextEditor[] = [];
    const isSource = (tab: vscode.Tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString();
    const watchTabs = vscode.window.tabGroups.onDidChangeTabs(({ opened }) => sourceTabs.push(...opened.filter(isSource)));
    const watchEditors = vscode.window.onDidChangeVisibleTextEditors(editors =>
      visibleSources.push(...editors.filter(editor => editor.document.uri.toString() === uri.toString())));
    try {
      await claude.activate();
      // Ensure the chat already has a sidebar surface; opening a chat editor itself is not a source-tab leak.
      await vscode.commands.executeCommand('claude-vscode.sidebar.open');
      await vscode.workspace.fs.writeFile(uri, Buffer.from(source));
      const document = await vscode.workspace.openTextDocument(uri);
      const version = document.version;
      await config.update('aiChat', 'claude-code', vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
      await until(() => !!api._test.lastPosted(uri, 'update') &&
        api._test.lastPosted(uri, 'aiChatSetting')?.destination === 'claude-code');
      const wordTab = vscode.window.tabGroups.activeTabGroup.activeTab;
      const before = allTabs();
      await vscode.env.clipboard.writeText('unchanged');
      api._test.observeClaudeMention(command => {
        calls.push(command);
        assert.equal(vscode.window.activeTextEditor, undefined);
        assert.deepEqual(allTabs(), before);
      });
      await api._test.selectText(uri, 3, paragraphs[0].length + paragraphs[1].length + 9);
      await vscode.commands.executeCommand('mdEditor.sendSelectionToAi');
      await until(() => !!api._test.lastPosted(uri, 'aiChatResult'));
      assert.equal(api._test.lastPosted(uri, 'aiChatResult')?.message, 'Reference added to Claude Code');
      assert.deepEqual(calls, ['claude-vscode.focus', 'editor.action.clipboardPasteAction']);
      assert.ok(wordTab && allTabs().includes(wordTab));
      assert.deepEqual(allTabs(), before);
      assert.deepEqual(sourceTabs, []);
      assert.deepEqual(visibleSources, []);
      assert.equal(await vscode.env.clipboard.readText(), 'unchanged');
      assert.equal(document.version, version);
      assert.equal(document.getText(), source);
      assert.equal(document.isDirty, false);
      // Dirty documents now use the same quiet path, with no save/discard prompt.
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
      const edit = new vscode.WorkspaceEdit();
      edit.insert(uri, new vscode.Position(0, 0), 'Unsaved ');
      assert.ok(await vscode.workspace.applyEdit(edit));
      const dirtyVersion = document.version;
      const dirtyText = document.getText();
      assert.equal(document.isDirty, true);
      await until(() => api._test.lastPosted(uri, 'update')?.version === dirtyVersion);
      const beforeResults = api._test.postedTypes(uri).filter(type => type === 'aiChatResult').length;
      await api._test.selectText(uri, 3, paragraphs[0].length + 8);
      await vscode.commands.executeCommand('mdEditor.sendSelectionToAi');
      await until(() => api._test.postedTypes(uri).filter(type => type === 'aiChatResult').length > beforeResults);
      assert.equal(api._test.lastPosted(uri, 'aiChatResult')?.message, 'Reference added to Claude Code');
      assert.equal(await vscode.env.clipboard.readText(), 'unchanged');
      assert.deepEqual(calls.slice(2), ['claude-vscode.focus', 'editor.action.clipboardPasteAction']);
      assert.deepEqual(sourceTabs, []);
      assert.deepEqual(visibleSources, []);
      assert.deepEqual(allTabs(), before);
      assert.equal(document.version, dirtyVersion);
      assert.equal(document.getText(), dirtyText);
      assert.equal(document.isDirty, true);
    } finally {
      api._test.observeClaudeMention();
      watchTabs.dispose();
      watchEditors.dispose();
      const fixture = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString());
      if (fixture?.isDirty) await fixture.save(); // Only the disposable integration fixture.
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await config.update('aiChat', oldSetting, vscode.ConfigurationTarget.Global);
      await vscode.env.clipboard.writeText(previous);
      await vscode.workspace.fs.delete(uri);
    }
  });
});
