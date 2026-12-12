// Host integration tests. The webview DOM can't be driven from the extension host, so messages are
// injected through the test-only `_test` API returned by activate().
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

const src = path.resolve(__dirname, '../fixtures/integration');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | false | undefined | null | Promise<T | false | undefined | null>, msg: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(50);
  }
  assert.fail('timeout: ' + msg);
}

describe('Word view host', () => {
  let tmp: string, api: TestApi, uri: vscode.Uri, doc: vscode.TextDocument;
  const customTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputCustom);

  before(async () => {
    api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
  });
  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-fx-')));
    for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(tmp, f));
    uri = vscode.Uri.file(path.join(tmp, 'doc.md'));
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    doc = await vscode.workspace.openTextDocument(uri);
    await api._test.simulateWebviewMessage(uri, { type: 'ready' });
    await sleep(600); // let the real webview's own `ready` round-trip settle so counts are stable
  });
  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('opens the custom editor and answers ready with resources then update', async () => {
    assert.strictEqual((vscode.window.tabGroups.activeTabGroup.activeTab?.input as vscode.TabInputCustom | undefined)?.viewType, 'mdEditor.word');
    // the webview also asks for backlinks etc. after it loads, so check order by type, not the very last message
    const types = api._test.postedTypes(uri);
    const at = (t: string) => types.lastIndexOf(t);
    assert.ok(at('settings') >= 0 && at('settings') < at('resources') && at('resources') < at('update'), types.join(','));
    assert.strictEqual(api._test.lastPosted(uri, 'update')?.markdown, doc.getText());
  });

  it('routes reading commands and restores the per-file reading position when reopened', async () => {
    const position = { block: 1, fingerprint: 42, offset: -8 };
    const before = doc.getText();
    await vscode.commands.executeCommand('mdEditor.toggleReadingMode');
    assert.equal(api._test.lastPosted(uri, 'pageAction')?.action, 'toggleReadingMode');
    await vscode.commands.executeCommand('mdEditor.backToReadingPosition');
    assert.equal(api._test.lastPosted(uri, 'pageAction')?.action, 'backToReadingPosition');
    await api._test.simulateWebviewMessage(uri, { type: 'readingPosition', position });
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');

    const other = vscode.Uri.file(path.join(tmp, 'other.md'));
    await vscode.commands.executeCommand('vscode.openWith', other, 'mdEditor.word');
    await until(() => api._test.lastPosted(other, 'update'), 'other file rendered');
    assert.equal(api._test.lastPosted(other, 'update')?.readingPosition, undefined);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');

    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    const reopened = await until(() => api._test.lastPosted(uri, 'update'), 'reading position on reopen');
    assert.deepEqual(reopened.readingPosition, position);
    assert.equal((await vscode.workspace.openTextDocument(uri)).isDirty, false);
    assert.equal((await vscode.workspace.fs.readFile(uri)).toString(), before);
  });

  it('sends validated reading settings on ready and again when they change', async () => {
    const cfg = vscode.workspace.getConfiguration('mdEditor');
    try {
      await cfg.update('font', 'lexend', vscode.ConfigurationTarget.Global);
      await cfg.update('uiSize', 99, vscode.ConfigurationTarget.Global);
      await cfg.update('lineSpacing', 'bogus', vscode.ConfigurationTarget.Global);
      const s = await until(() => { const m = api._test.lastPosted(uri); return m && m.type === 'settings' && m.settings.font === 'lexend' && m.settings; }, 'settings broadcast');
      assert.strictEqual(s.uiSize, 28, 'clamped');
      assert.strictEqual(s.lineSpacing, 'comfortable', 'unknown value falls back to the default');
      assert.strictEqual(doc.isDirty, false, 'settings never touch the document');
    } finally {
      for (const k of ['font', 'uiSize', 'lineSpacing']) await cfg.update(k, undefined, vscode.ConfigurationTarget.Global);
    }
  });

  it('copies a code block to the clipboard without touching the document', async () => {
    await api._test.simulateWebviewMessage(uri, { type: 'copyText', text: 'echo "hi"\nexit 0' });
    assert.strictEqual(await vscode.env.clipboard.readText(), 'echo "hi"\nexit 0');
    assert.strictEqual(doc.isDirty, false);
  });

  it('copies the Markdown path from its workspace folder with spaces and forward slashes', async () => {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    assert.ok(root);
    const folder = vscode.Uri.joinPath(root, 'Project notes');
    const file = vscode.Uri.joinPath(folder, 'Release plan.md');
    const previous = await vscode.env.clipboard.readText();
    try {
      await vscode.workspace.fs.createDirectory(folder);
      await vscode.workspace.fs.writeFile(file, Buffer.from('# Release plan\n'));
      await vscode.commands.executeCommand('vscode.openWith', file, 'mdEditor.word');
      await vscode.commands.executeCommand('mdEditor.copyRelativePath');
      assert.equal(await vscode.env.clipboard.readText(), 'Project notes/Release plan.md');
      await vscode.commands.executeCommand('mdEditor.copyRelativePath', uri);
      assert.equal(await vscode.env.clipboard.readText(), 'Project notes/Release plan.md', 'a file outside the workspace never copies an absolute path');
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      await vscode.workspace.fs.delete(folder, { recursive: true, useTrash: false });
      await vscode.env.clipboard.writeText(previous);
    }
  });

  it('webview edit applies a minimal range and does not echo', async () => {
    const before = doc.getText();
    const changes: vscode.TextDocumentContentChangeEvent[] = [];
    const sub = vscode.workspace.onDidChangeTextDocument((e) => e.document === doc && changes.push(...e.contentChanges));
    const n = api._test.postedCount(uri);
    await api._test.simulateWebviewMessage(uri, { type: 'edit', markdown: before.replace('world', 'brave world'), baseVersion: doc.version });
    await sleep(200);
    sub.dispose();
    assert.strictEqual(doc.getText(), before.replace('world', 'brave world'));
    assert.strictEqual(changes.length, 1);
    assert.strictEqual(changes[0].text, 'brave ');
    assert.strictEqual(changes[0].rangeLength, 0);
    assert.strictEqual(api._test.postedCount(uri), n, 'no update posted back');
  });

  it('applies and acknowledges an edit before saving to disk', async () => {
    const markdown = doc.getText().replace('world', 'saved world');
    await Promise.all([
      api._test.simulateWebviewMessage(uri, { type: 'edit', markdown, baseVersion: doc.version, revision: 1 }),
      api._test.simulateWebviewMessage(uri, { type: 'saveDocument' }),
    ]);
    assert.strictEqual(fs.readFileSync(uri.fsPath, 'utf8'), markdown);
    assert.strictEqual(doc.isDirty, false);
    assert.deepStrictEqual(api._test.lastPosted(uri, 'editAccepted'), { type: 'editAccepted', revision: 1 });
  });

  it('external edit posts update', async () => {
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(0, 0), 'X');
    await vscode.workspace.applyEdit(edit);
    await until(() => api._test.lastPosted(uri, 'update')?.markdown === doc.getText(), 'update after external edit');
    assert.ok(api._test.lastPosted(uri, 'update')?.markdown.startsWith('X'));
  });

  it('stale webview edit (based on a version before an external change) is rejected and resynced', async () => {
    const staleBase = doc.version;
    const before = doc.getText();
    const edit = new vscode.WorkspaceEdit();
    edit.insert(uri, new vscode.Position(0, 0), 'EXTERNAL ');
    await vscode.workspace.applyEdit(edit);
    const external = doc.getText();
    await api._test.simulateWebviewMessage(uri, { type: 'edit', markdown: before + 'typed\n', baseVersion: staleBase });
    await sleep(200);
    assert.strictEqual(doc.getText(), external, 'external change survives');
    const last = api._test.lastPosted(uri);
    assert.ok(last);
    assert.strictEqual(last.type, 'update');
    assert.strictEqual(last.markdown, external);
    assert.strictEqual(last.version, doc.version);
  });

  it('undo of a webview edit posts update', async () => {
    const before = doc.getText();
    await api._test.simulateWebviewMessage(uri, { type: 'edit', markdown: before + '\nmore\n', baseVersion: doc.version });
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside });
    await until(() => vscode.window.activeTextEditor?.document === doc, 'native editor focused for undo');
    await vscode.commands.executeCommand('undo');
    await until(() => doc.getText() === before && api._test.lastPosted(uri, 'update')?.markdown === before, 'update after undo');
  });

  it('listPages returns workspace markdown files with hrefs relative to the document', async () => {
    await api._test.simulateWebviewMessage(uri, { type: 'listPages', requestId: 42 });
    const reply = api._test.lastPosted(uri);
    assert.ok(reply);
    assert.strictEqual(reply.type, 'pages');
    assert.strictEqual(reply.requestId, 42);
    const smoke = reply.pages.find((p) => p.detail === 'smoke.md');
    assert.ok(smoke, 'workspace fixture smoke.md is listed; got: ' + JSON.stringify(reply.pages.slice(0, 5)));
    assert.strictEqual(smoke.title, 'smoke');
    const fixtures = path.resolve(__dirname, '../fixtures');
    assert.strictEqual(fs.realpathSync(path.resolve(tmp, decodeURIComponent(smoke.href))), fs.realpathSync(path.join(fixtures, 'smoke.md')), 'href resolves from the document folder');
    assert.ok(reply.pages.every((p) => !p.href.includes('node_modules')), 'excluded folders are skipped');
    const sorted = [...reply.pages].map((p) => p.detail).sort((a, b) => a.localeCompare(b));
    assert.deepStrictEqual(reply.pages.map((p) => p.detail), sorted, 'sorted by path');
  });

  it('opens the rendered comparison from an active native Markdown diff', async () => {
    const other = vscode.Uri.file(path.join(tmp, 'other.md'));
    await vscode.commands.executeCommand('vscode.diff', uri, other, 'Markdown fixture diff');
    await until(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff, 'native diff tab');
    await vscode.commands.executeCommand('mdEditor.compare');
    await until(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputWebview, 'comparison webview');
    assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab?.label.includes('Markdown fixture diff'));
    assert.ok(vscode.window.tabGroups.all.flatMap((group) => group.tabs).some((tab) => tab.input instanceof vscode.TabInputTextDiff));
    assert.strictEqual(doc.isDirty, false);
  });

  it('showSource opens a text editor in column 2 on the same document', async () => {
    await vscode.commands.executeCommand('mdEditor.showSource');
    await until(() => api._test.lastPosted(uri, 'paneLayout')?.fitAvailableWidth === true, 'Word View fits its split pane');
    const ed = await until(() => vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString()), 'text editor');
    assert.strictEqual(ed.viewColumn, vscode.ViewColumn.Two);
    const source = await vscode.window.showTextDocument(doc, vscode.ViewColumn.Two);
    const visibleLine = source.visibleRanges[0]?.start.line ?? source.selection.active.line;
    const before = customTabs().length;
    await vscode.commands.executeCommand('mdEditor.toggleView');
    await until(() => (vscode.window.tabGroups.activeTabGroup.activeTab?.input as vscode.TabInputCustom | undefined)?.viewType === 'mdEditor.word', 'existing Word view is focused');
    assert.strictEqual(customTabs().length, before);
    assert.deepStrictEqual(api._test.lastPosted(uri, 'revealSourceLine'), { type: 'revealSourceLine', line: visibleLine });
  });

  it('saveImage writes the file, replies a relative path, rejects traversal', async () => {
    const data = Buffer.from('PNGDATA').toString('base64');
    await api._test.simulateWebviewMessage(uri, { type: 'saveImage', requestId: 7, name: 'My Pic.PNG', mime: 'image/png', data });
    const reply = api._test.lastPosted(uri);
    assert.ok(reply);
    assert.deepStrictEqual(reply, { type: 'imageSaved', requestId: 7, path: 'assets/my-pic.png' });
    assert.strictEqual(fs.readFileSync(path.join(tmp, 'assets/my-pic.png'), 'utf8'), 'PNGDATA');
    await api._test.simulateWebviewMessage(uri, { type: 'saveImage', requestId: 8, name: 'My Pic.PNG', mime: 'image/png', data });
    assert.strictEqual(api._test.lastPosted(uri, 'imageSaved')?.path, 'assets/my-pic-1.png');
    await api._test.simulateWebviewMessage(uri, { type: 'saveImage', requestId: 9, name: '../evil.png', mime: 'image/png', data });
    assert.deepStrictEqual(api._test.lastPosted(uri, 'imageSaved'), { type: 'imageSaved', requestId: 9, path: undefined });
    assert.ok(!fs.existsSync(path.join(tmp, 'evil.png')));
  });

  it('openLink resolves a relative Markdown path and ignores command links', async () => {
    assert.strictEqual(customTabs().length, 1);
    await api._test.simulateWebviewMessage(uri, { type: 'openLink', href: 'other.md#intro' });
    const active = () => vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const target = await until(() => {
      const input = active();
      return input instanceof vscode.TabInputText && input.uri.fsPath === path.join(tmp, 'other.md') ? input : undefined;
    }, 'Markdown source tab');
    await api._test.simulateWebviewMessage(uri, { type: 'openLink', href: 'command:workbench.action.closeAllEditors' });
    await sleep(200);
    assert.strictEqual(active(), target);
    assert.strictEqual(customTabs().length, 1);
  });
});
