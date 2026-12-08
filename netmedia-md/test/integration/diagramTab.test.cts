// Diagram tabs (host/diagramTab.ts): one mermaid block in its own editor tab, edits written into that block only.
// The tab's webview is played through the test-only `_test.simulateTabMessage`; the real webview runs too.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | false | undefined | null, msg: string): Promise<T> {
  for (let i = 0; i < 100; i++) { const v = fn(); if (v) return v; await sleep(50); }
  assert.fail('timeout: ' + msg);
}
const DOC = [
  '# Flows', '', '```mermaid', 'flowchart TD', '    a --> b', '```', '',
  '> ```mermaid', '> flowchart LR', '>     x[Start] --> y[End]', '> ```', '', 'Tail.', '',
].join('\n');
const tabDoc = (body: string) => '```mermaid\n' + body + '\n```\n';

describe('Diagram tab', () => {
  let api: TestApi, uri: vscode.Uri, tmp: string;
  const tab = () => api._test.diagramTabs()[0];
  const lastUpdate = () => [...(tab()?.posted ?? [])].reverse().find((m) => m.type === 'update') as { markdown: string; version: number } | undefined;
  const text = async () => (await vscode.workspace.openTextDocument(uri)).getText();

  before(async () => { api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate(); });
  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-tab-'));
    uri = vscode.Uri.file(path.join(tmp, 'flows.md'));
    fs.writeFileSync(uri.fsPath, DOC);
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    await api._test.simulateWebviewMessage(uri, { type: 'ready' });
    await sleep(400);
  });
  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('opens one block in its own tab and writes edits into that block only', async () => {
    await api._test.simulateWebviewMessage(uri, { type: 'openDiagramTab', index: 1, text: 'flowchart LR\n    x[Start] --> y[End]' });
    const t = await until(() => tab(), 'tab opened');
    assert.equal(t.title, 'flows.md · Diagram 2');
    assert.equal(t.index, 1);
    await api._test.simulateTabMessage(0, { type: 'ready' });
    const u = await until(() => lastUpdate(), 'update sent');
    assert.equal(u.markdown, tabDoc('flowchart LR\n    x[Start] --> y[End]'));

    // the same block again: the open tab is reused
    await api._test.simulateWebviewMessage(uri, { type: 'openDiagramTab', index: 1, text: 'flowchart LR\n    x[Start] --> y[End]' });
    assert.equal(api._test.diagramTabs().length, 1);

    await api._test.simulateTabMessage(0, { type: 'edit', markdown: tabDoc('flowchart LR\n    x[Start] --> y[Done]'), baseVersion: lastUpdate()!.version, revision: 1 });
    assert.equal(await text(), DOC.replace('>     x[Start] --> y[End]', '>     x[Start] --> y[Done]'));
    assert.ok(tab().posted.some((m) => m.type === 'editAccepted' && m.revision === 1));
  });

  it('ignores a stale edit, follows the block when it moves, updates on outside edits, closes when it is deleted', async () => {
    await api._test.simulateWebviewMessage(uri, { type: 'openDiagramTab', index: 0, text: 'flowchart TD\n    a --> b' });
    await until(() => tab(), 'tab opened');
    await api._test.simulateTabMessage(0, { type: 'ready' });
    await until(() => lastUpdate(), 'update');
    const before = await text();
    await api._test.simulateTabMessage(0, { type: 'edit', markdown: tabDoc('flowchart TD\n    a --> z'), baseVersion: -1, revision: 2 });
    assert.equal(await text(), before, 'stale edit not written');

    const doc = await vscode.workspace.openTextDocument(uri);
    const insert = new vscode.WorkspaceEdit();
    insert.insert(uri, new vscode.Position(1, 0), '\n```mermaid\nflowchart TD\n    n --> m\n```\n');
    assert.ok(await vscode.workspace.applyEdit(insert));
    await until(() => tab()?.index === 1, 'block followed to index 1');

    const change = new vscode.WorkspaceEdit();
    const at = doc.getText().indexOf('    a --> b');
    change.replace(uri, new vscode.Range(doc.positionAt(at), doc.positionAt(at + '    a --> b'.length)), '    a --> c');
    assert.ok(await vscode.workspace.applyEdit(change));
    await until(() => lastUpdate()?.markdown === tabDoc('flowchart TD\n    a --> c'), 'outside edit reached the tab');

    const start = doc.getText().indexOf('```mermaid\nflowchart TD\n    a --> c');
    const del = new vscode.WorkspaceEdit();
    del.delete(uri, new vscode.Range(doc.positionAt(start), doc.positionAt(start + '```mermaid\nflowchart TD\n    a --> c\n```\n'.length)));
    assert.ok(await vscode.workspace.applyEdit(del));
    await until(() => api._test.diagramTabs().length === 0, 'tab closed');
  });
});
