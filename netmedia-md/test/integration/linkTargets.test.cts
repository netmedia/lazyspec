// The link box's file list: every project file, markdown pages first, then images, then other files; hrefs relative to the doc.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

describe('Word view link targets', () => {
  let tmp: string, api: TestApi, uri: vscode.Uri;
  const write = (rel: string, text = 'x') => { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), text); };
  before(async () => { api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate(); });
  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-targets-')));
    write('notes/doc.md', '# Doc\n');
    write('notes/roadmap.md', '# Roadmap\n');
    write('assets/logo.png');
    write('docs/board.pdf');
    uri = vscode.Uri.file(path.join(tmp, 'notes/doc.md'));
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
  });
  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('lists the doc folder (outside the workspace) with pages first and relative hrefs', async () => {
    await api._test.simulateWebviewMessage(uri, { type: 'listLinkTargets', requestId: 7 });
    const r = api._test.lastPosted(uri, 'linkTargets');
    assert.ok(r);
    assert.strictEqual(r.requestId, 7);
    // files beside the document have plain relative hrefs; the workspace (test fixtures) ones start with ../
    const beside = r.targets.filter((t) => !t.href.startsWith('..'));
    assert.deepStrictEqual(beside.map((t) => [t.kind, t.title, t.href]), [['page', 'roadmap', 'roadmap.md']], 'only notes/ is scanned beside the doc, without the doc itself');
    const kinds = r.targets.map((t) => t.kind);
    assert.deepStrictEqual(kinds, [...kinds].sort((a, b) => ['page', 'image', 'file'].indexOf(a) - ['page', 'image', 'file'].indexOf(b)), 'pages, then images, then files');
  });
});
