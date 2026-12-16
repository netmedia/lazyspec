// file:line links from a chat: the text editor another extension opens becomes the Word view at that same source line.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('chat links to a Markdown line', () => {
  let tmp: string, api: TestApi, uri: vscode.Uri, previous: boolean | undefined, autoSave: string | undefined;
  const settings = () => vscode.workspace.getConfiguration('mdEditor');
  const files = () => vscode.workspace.getConfiguration('files');
  const tabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs);
  const isWord = (tab: vscode.Tab | undefined) => tab?.input instanceof vscode.TabInputCustom && tab.input.viewType === 'mdEditor.word';
  async function until(check: () => boolean, what: string) {
    for (let i = 0; i < 120; i++) { if (check()) return; await sleep(50); }
    assert.fail('Timed out: ' + what + ' ' + JSON.stringify([api._test.lastPosted(uri, 'revealSourceLine'), tabs().map(t => [t.label, isWord(t), t.isActive, t.isDirty, t.group.viewColumn]), vscode.window.visibleTextEditors.map(e => e.selection.start.line)]));
  }
  /** Claude Code opens the file first and selects the line once the editor is there. */
  const click = (line: number) => vscode.window.showTextDocument(uri).then((editor) => {
    const at = new vscode.Position(line - 1, 0);
    editor.selection = new vscode.Selection(at, at);
  });
  const landed = (line: number) => until(() => {
    const posted = api._test.lastPosted(uri, 'revealSourceLine');
    return isWord(vscode.window.tabGroups.activeTabGroup.activeTab) && tabs().every((tab) => !(tab.input instanceof vscode.TabInputText)) &&
      posted?.line === line - 1 && posted.exact === true;
  }, 'Word view at line ' + line);

  before(async () => {
    api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    previous = settings().inspect<boolean>('openByDefault')?.globalValue;
    autoSave = files().inspect<string>('autoSave')?.globalValue;
    await settings().update('openByDefault', true, vscode.ConfigurationTarget.Global);
  });
  after(async () => {
    await settings().update('openByDefault', previous, vscode.ConfigurationTarget.Global);
    await files().update('autoSave', autoSave, vscode.ConfigurationTarget.Global);
  });
  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-chat-')));
    uri = vscode.Uri.file(path.join(tmp, 'offer.md'));
    fs.writeFileSync(uri.fsPath, '# Offer\n\n' + Array.from({ length: 60 }, (_, i) => `- item ${i + 1}`).join('\n') + '\n');
  });
  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('opens the Word view at the line, then moves the open view to another line', async () => {
    await click(42);
    await landed(42);
    await click(17);
    await landed(17);
    await click(17);
    await landed(17);
    assert.equal(tabs().filter(isWord).length, 1);
    assert.equal((await vscode.workspace.openTextDocument(uri)).isDirty, false);
  });

  it('waits for auto save when the file was just edited', async () => {
    await files().update('autoSave', 'afterDelay', vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    await until(() => tabs().some(isWord), 'Word view');
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(0, 7), ' draft');
    await vscode.workspace.applyEdit(edit);
    await click(30);
    await landed(30);
    assert.ok(fs.readFileSync(uri.fsPath, 'utf8').startsWith('# Offer draft\n'));
  });

  it('opens without a jump when no line was asked for', async () => {
    await vscode.window.showTextDocument(uri);
    await until(() => isWord(vscode.window.tabGroups.activeTabGroup.activeTab), 'Word view');
    await sleep(300);
    assert.equal(api._test.lastPosted(uri, 'revealSourceLine'), undefined);
  });
});
