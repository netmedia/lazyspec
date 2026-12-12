import assert from 'node:assert/strict';
import path from 'node:path';
import vscode from 'vscode';

const fixtures = path.resolve(__dirname, '../fixtures');

describe('Word view smoke', () => {
  it('opens a .md file in the custom editor', async () => {
    const uri = vscode.Uri.file(path.join(fixtures, 'smoke.md'));
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.ok(tab?.input instanceof vscode.TabInputCustom, 'active tab is a custom editor');
    assert.strictEqual(tab.input.viewType, 'mdEditor.word');
  });

  it('switches from a resource-backed Markdown preview to Visual Markdown', async function () {
    const preview = 'vscode.markdown.preview.editor';
    const contributed = vscode.extensions.getExtension('vscode.markdown-language-features')?.packageJSON?.contributes?.customEditors;
    if (!Array.isArray(contributed) || !contributed.some((editor: { viewType: string }) => editor.viewType === preview)) this.skip();
    const uri = vscode.Uri.file(path.join(fixtures, 'smoke.md'));
    await vscode.commands.executeCommand('vscode.openWith', uri, preview);
    const active = () => vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const before = active();
    assert.ok(before instanceof vscode.TabInputCustom && before.viewType === preview);
    await vscode.commands.executeCommand('mdEditor.toggleView');
    const after = active();
    assert.ok(after instanceof vscode.TabInputCustom && after.viewType === 'mdEditor.word');
    assert.equal(after.uri.toString(), uri.toString());
  });
});

describe('Word view does not touch files it only displays', () => {
  it('opening an un-normalized file leaves it clean and byte-identical', async () => {
    const uri = vscode.Uri.file(path.join(fixtures, 'integration/unnormalized.md'));
    const before = (await vscode.workspace.fs.readFile(uri)).toString();
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    await new Promise((r) => setTimeout(r, 2000)); // real webview: ready → update → render, plus debounce window
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    assert.ok(doc, 'document is open');
    assert.strictEqual(doc.isDirty, false, 'not dirty after open');
    assert.strictEqual(doc.getText(), before, 'text unchanged after open');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });

  it('opening a document with a flowchart (styled render, Edit diagram offered) writes nothing', async () => {
    const uri = vscode.Uri.file(path.join(fixtures, 'integration/flowchart.md'));
    const before = (await vscode.workspace.fs.readFile(uri)).toString();
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    await new Promise((r) => setTimeout(r, 2500)); // webview ready → mermaid bundle → styled render, plus debounce window
    const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    assert.ok(doc, 'document is open');
    assert.strictEqual(doc.isDirty, false, 'not dirty after open');
    assert.strictEqual(doc.getText(), before, 'text unchanged after open');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });
});
