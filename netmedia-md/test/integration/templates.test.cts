// `/template` host side: `.templates` folders next to the document, titles/descriptions from files, and readTemplate
// refusing anything listTemplates would not return. Messages are injected through the test-only `_test` API.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { WebviewMessage } from '../../src/protocol';
import type { TestApi } from './helpers.cjs';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Templates (host)', () => {
  let tmp: string, api: TestApi, uri: vscode.Uri;

  before(async () => {
    api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
  });
  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-tpl-'));
    fs.mkdirSync(path.join(tmp, '.templates'));
    fs.writeFileSync(path.join(tmp, '.templates/product-spec.md'), 'Problem and goals.\n\n## Scope\n');
    fs.writeFileSync(path.join(tmp, '.templates/meeting.md'), '---\ntitle: Meeting notes\ndescription: Attendees and decisions\n---\n## Attendees\n\n{{date}}\n');
    fs.writeFileSync(path.join(tmp, '.templates/readme.txt'), 'not markdown');
    fs.writeFileSync(path.join(tmp, 'secret.md'), '# not a template\n');
    uri = vscode.Uri.file(path.join(tmp, 'doc.md'));
    fs.writeFileSync(uri.fsPath, '# Doc\n');
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    await api._test.simulateWebviewMessage(uri, { type: 'ready' });
    await sleep(600);
  });
  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const ask = async <T extends 'templates' | 'template'>(msg: Extract<WebviewMessage, { type: 'listTemplates' | 'readTemplate' }>, replyType: T) => {
    await api._test.simulateWebviewMessage(uri, msg);
    const reply = api._test.lastPosted(uri, replyType);
    assert.ok(reply);
    return reply;
  };

  it('lists the .md files of the .templates folder with title and description', async () => {
    const r = await ask({ type: 'listTemplates', requestId: 1 }, 'templates');
    assert.strictEqual(r.type, 'templates');
    assert.strictEqual(r.requestId, 1);
    const by = Object.fromEntries(r.templates.map((t) => [t.title, t]));
    assert.deepStrictEqual(Object.keys(by).sort(), ['Meeting notes', 'Product spec']);
    assert.strictEqual(by['Meeting notes'].description, 'Attendees and decisions');
    assert.strictEqual(by['Product spec'].description, 'Problem and goals.');
    assert.ok(by['Product spec'].detail.endsWith('product-spec.md'));
  });

  it('reads a listed template and refuses everything else', async () => {
    const list = (await ask({ type: 'listTemplates', requestId: 1 }, 'templates')).templates;
    const spec = list.find((t) => t.title === 'Product spec');
    assert.ok(spec);
    const ok = await ask({ type: 'readTemplate', requestId: 2, path: spec.path }, 'template');
    assert.strictEqual(ok.type, 'template');
    assert.ok(ok.markdown?.includes('## Scope'));
    for (const bad of [vscode.Uri.file(path.join(tmp, 'secret.md')).toString(), vscode.Uri.file(path.join(tmp, '.templates/../secret.md')).toString(), path.join(tmp, 'secret.md'), '../secret.md', '']) {
      const r = await ask({ type: 'readTemplate', requestId: 3, path: bad }, 'template');
      assert.strictEqual(r.markdown, null, `refused ${bad}`);
    }
  });

  it('reading a template never changes the document', async () => {
    const doc = await vscode.workspace.openTextDocument(uri);
    const before = doc.getText();
    const list = (await ask({ type: 'listTemplates', requestId: 1 }, 'templates')).templates;
    await ask({ type: 'readTemplate', requestId: 2, path: list[0].path }, 'template');
    assert.strictEqual(doc.getText(), before);
    assert.strictEqual(doc.isDirty, false);
  });
});
