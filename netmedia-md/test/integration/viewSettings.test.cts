// View menu messages persist personal settings across Word Views and editor disposal without editing Markdown.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { ViewSettings } from '../../src/protocol';
import type { TestApi } from './helpers.cjs';

async function until(predicate: () => boolean, message: string) {
  const deadline = Date.now() + 10_000;
  while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(predicate(), message);
}

describe('Word View settings persistence', () => {
  it('broadcasts all three user choices and restores them on close/reopen and all-editor disposal', async function () {
    this.timeout(60_000);
    const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    const cfg = vscode.workspace.getConfiguration('mdEditor');
    const target = vscode.ConfigurationTarget.Global;
    const defaults = { pageWidth: 'normal', readingMode: false, paragraphFocus: true } as const;
    const chosen = { pageWidth: 'wide', readingMode: true, paragraphFocus: false } as const;
    const keys = ['pageWidth', 'readingMode', 'paragraphFocus'] as const;
    const previous = keys.map(key => cfg.inspect(key)?.globalValue);
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-view-settings-')));
    const uris = ['first.md', 'second.md'].map(name => vscode.Uri.file(path.join(tmp, name)));
    const markdown = '# Settings\n\nA paragraph.\n';
    const matches = (uri: vscode.Uri, expected: Pick<ViewSettings, typeof keys[number]>) => {
      const settings = api._test.lastPosted(uri, 'settings')?.settings;
      return !!settings && keys.every(key => settings[key] === expected[key]);
    };
    const open = async (uri: vscode.Uri, expected: Pick<ViewSettings, typeof keys[number]>, column: vscode.ViewColumn) => {
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word', column);
      await until(() => !!api._test.lastPosted(uri, 'update') && matches(uri, expected), 'settings before document update');
      const types = api._test.postedTypes(uri);
      assert.ok(types.indexOf('settings') < types.indexOf('update'));
    };
    try {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      for (const key of keys) await cfg.update(key, defaults[key], target);
      for (const uri of uris) fs.writeFileSync(uri.fsPath, markdown);
      await open(uris[0], defaults, vscode.ViewColumn.One);
      await open(uris[1], defaults, vscode.ViewColumn.Two);
      const docs = await Promise.all(uris.map(uri => vscode.workspace.openTextDocument(uri)));
      const versions = docs.map(doc => doc.version);
      await api._test.simulateWebviewMessage(uris[0], { type: 'setPageWidth', width: chosen.pageWidth });
      await api._test.simulateWebviewMessage(uris[0], { type: 'setReadingMode', enabled: chosen.readingMode });
      await api._test.simulateWebviewMessage(uris[0], { type: 'setParagraphFocus', enabled: chosen.paragraphFocus });
      await until(() => uris.every(uri => matches(uri, chosen)), 'both open Word Views receive the saved choices');
      for (const key of keys) assert.equal(vscode.workspace.getConfiguration('mdEditor').inspect(key)?.globalValue, chosen[key]);
      for (const [i, doc] of docs.entries()) {
        assert.equal(doc.isDirty, false);
        assert.equal(doc.version, versions[i]);
      }

      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      await until(() => !api._test.lastPosted(uris[1], 'settings'), 'second Word View disposed');
      await open(uris[1], chosen, vscode.ViewColumn.Two);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await until(() => uris.every(uri => !api._test.lastPosted(uri, 'settings')), 'all Word Views disposed');
      await open(uris[0], chosen, vscode.ViewColumn.One);
      await open(uris[1], chosen, vscode.ViewColumn.Two);

      // Turning a saved preference off/on is also persisted and applied without touching the file.
      await api._test.simulateWebviewMessage(uris[1], { type: 'setReadingMode', enabled: false });
      await api._test.simulateWebviewMessage(uris[1], { type: 'setParagraphFocus', enabled: true });
      await api._test.simulateWebviewMessage(uris[1], { type: 'setPageWidth', width: 'normal' });
      await until(() => uris.every(uri => matches(uri, defaults)), 'both views return to the selected defaults');
      for (const uri of uris) {
        const doc = await vscode.workspace.openTextDocument(uri);
        assert.equal(doc.isDirty, false);
        assert.equal(doc.getText(), markdown);
        assert.equal(fs.readFileSync(uri.fsPath, 'utf8'), markdown);
      }
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      for (const [i, key] of keys.entries()) await cfg.update(key, previous[i], target);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('saves text size, line spacing and font from the menu and rejects unknown values', async function () {
    this.timeout(60_000);
    const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    const cfg = () => vscode.workspace.getConfiguration('mdEditor');
    const target = vscode.ConfigurationTarget.Global;
    const keys = ['textSize', 'lineSpacing', 'font'] as const;
    const previous = keys.map(key => cfg().inspect(key)?.globalValue);
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-reading-prefs-')));
    const uri = vscode.Uri.file(path.join(tmp, 'a.md'));
    fs.writeFileSync(uri.fsPath, '# Prefs\n');
    const shown = () => api._test.lastPosted(uri, 'settings')?.settings;
    try {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await cfg().update('textSize', 20, target);
      await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word', vscode.ViewColumn.One);
      await until(() => shown()?.textSize === 20, 'starts at 20px');
      await api._test.simulateWebviewMessage(uri, { type: 'textSize', action: 'larger' });
      await until(() => (shown()?.textSize ?? 0) > 20, 'larger text applied');
      assert.ok((cfg().inspect<number>('textSize')?.globalValue ?? 0) > 20);
      await api._test.simulateWebviewMessage(uri, { type: 'textSize', action: 'reset' });
      await until(() => shown()?.textSize === 0, 'reset follows the editor font');
      await api._test.simulateWebviewMessage(uri, { type: 'setReadingPref', key: 'lineSpacing', value: 'relaxed' });
      await api._test.simulateWebviewMessage(uri, { type: 'setReadingPref', key: 'font', value: 'lexend' });
      await until(() => shown()?.lineSpacing === 'relaxed' && shown()?.font === 'lexend', 'spacing and font applied');
      assert.equal(cfg().inspect('font')?.globalValue, 'lexend');
      await api._test.simulateWebviewMessage(uri, { type: 'setReadingPref', key: 'font', value: 'comic-sans' });
      await new Promise(resolve => setTimeout(resolve, 300));
      assert.equal(cfg().inspect('font')?.globalValue, 'lexend');
      assert.equal(fs.readFileSync(uri.fsPath, 'utf8'), '# Prefs\n');
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      for (const [i, key] of keys.entries()) await cfg().update(key, previous[i], target);
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
