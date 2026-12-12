// The opt-in wishlist is shared between unrelated files and follows agent edits on disk.
import assert from 'node:assert/strict';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

async function until(predicate: () => boolean, phase: string): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (predicate()) return;
    await delay(75);
  }
  assert.fail(`Wishlist state was not broadcast after ${phase}`);
}

describe('Development wishlist', () => {
  it('is hidden by default, refreshes in every pane and preserves wishes when disabled', async () => {
    const root = process.env.MD_TEST_WISHLIST_ROOT;
    assert.ok(root);
    const cfg = vscode.workspace.getConfiguration();
    const setting = 'mdEditor.wishlist.enabled';
    const fixtures = vscode.workspace.workspaceFolders?.[0]?.uri;
    assert.ok(fixtures);
    const note = vscode.Uri.joinPath(fixtures, 'wishlist-test.md');
    const other = vscode.Uri.joinPath(fixtures, 'wishlist-test-other.md');
    const project = join(root, 'md');
    const path = join(project, '2026-11-29-keyboard.md');
    const markdown = '---\ncreated: 2026-11-29T10:00:00.000Z\nstatus: open\n---\n\n# Keyboard navigation\n';
    const bytes = '# Document\n\nKeep me unchanged.\n';
    const api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    const state = (uri: vscode.Uri) => api._test.lastPosted(uri, 'wishlist');

    try {
      await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((group) => group.tabs));
      for (const uri of [note, other]) await writeFile(uri.fsPath, bytes);
      await vscode.commands.executeCommand('vscode.openWith', note, 'mdEditor.word', vscode.ViewColumn.One);
      await until(() => state(note)?.enabled === false, 'opening with default settings');
      await api._test.simulateWebviewMessage(note, { type: 'listWishes' });
      assert.equal(state(note)?.snapshot, undefined);
      await vscode.commands.executeCommand('mdEditor.openWishlist');
      await until(() => vscode.window.tabGroups.activeTabGroup.activeTab?.label === 'Settings', 'running the palette command while disabled');
      assert.equal(cfg.get(setting), false);
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');

      await cfg.update(setting, true, vscode.ConfigurationTarget.Global);
      await until(() => state(note)?.enabled === true, 'enabling');
      await vscode.commands.executeCommand('vscode.openWith', other, 'mdEditor.word', vscode.ViewColumn.Beside);
      await until(() => state(other)?.enabled === true, 'opening a second pane');
      await vscode.commands.executeCommand('mdEditor.openWishlist');
      assert.ok(api._test.lastPosted(other, 'openWishlist'));
      assert.equal(api._test.lastPosted(note, 'openWishlist'), undefined);
      await api._test.simulateWebviewMessage(other, { type: 'listWishes' });
      await until(() => [note, other].every((uri) => state(uri)?.snapshot?.folderExists === false), 'opening an empty list');
      await mkdir(project, { recursive: true });
      await writeFile(path, markdown);
      await until(() => [note, other].every((uri) => state(uri)?.snapshot?.items[0]?.status === 'open'), 'creating the first wish externally');

      const completed = markdown.replace('status: open', 'status: completed') + '\nVerified.\n';
      await writeFile(`${path}.tmp`, completed);
      await rename(`${path}.tmp`, path);
      await until(() => [note, other].every((uri) => state(uri)?.snapshot?.items[0]?.status === 'completed'), 'replacing the wish externally');
      await api._test.simulateWebviewMessage(other, { type: 'openWish', id: '2026-11-29-keyboard.md' });
      assert.equal(vscode.window.activeTextEditor?.document.uri.fsPath, path);

      await cfg.update(setting, false, vscode.ConfigurationTarget.Global);
      await until(() => [note, other].every((uri) => state(uri)?.enabled === false && state(uri)?.snapshot === undefined), 'disabling');
      assert.equal(await readFile(path, 'utf8'), completed);
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      await cfg.update(setting, true, vscode.ConfigurationTarget.Global);
      await until(() => state(other)?.enabled === true, 're-enabling');
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      assert.ok(tab?.input instanceof vscode.TabInputCustom && tab.input.uri.toString() === other.toString());
      await api._test.simulateWebviewMessage(other, { type: 'listWishes' });
      await until(() => state(other)?.snapshot?.items[0]?.status === 'completed', 'refreshing after re-enabling');
      for (const uri of [note, other]) assert.equal(await readFile(uri.fsPath, 'utf8'), bytes);
    } finally {
      await cfg.update(setting, undefined, vscode.ConfigurationTarget.Global);
      await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap((group) => group.tabs));
    }
  });
});
