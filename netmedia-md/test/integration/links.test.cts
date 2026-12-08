// Host integration tests for the link hover card: linkInfo (page/web/anchor/mail/missing + suggestions) and checkLinks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { WebviewMessage } from '../../src/protocol';
import type { TestApi } from './helpers.cjs';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Word view links', () => {
  let tmp: string, api: TestApi, uri: vscode.Uri, req = 0;
  const write = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), text); };
  type LinkRequest = Omit<Extract<WebviewMessage, { type: 'getLinkInfo' }>, 'requestId'>
    | Omit<Extract<WebviewMessage, { type: 'checkLinks' }>, 'requestId'>;
  const ask = async <T extends 'linkInfo' | 'linksChecked'>(msg: LinkRequest, replyType: T) => {
    const requestId = ++req;
    await api._test.simulateWebviewMessage(uri, { ...msg, requestId });
    const r = api._test.lastPosted(uri, replyType);
    assert.ok(r);
    assert.strictEqual('requestId' in r ? r.requestId : undefined, requestId);
    return r;
  };

  before(async () => { api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate(); });
  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-links-')));
    write('doc.md', '# Doc\n\n[a](notes/roadmap.md)\n');
    write('notes/roadmap.md', '---\ntitle: x\n---\n\n# Q4 Roadmap\n\nBilling ships in **November**.\n');
    write('notes/billing-service.md', '# Billing\n');
    write('data.csv', 'a,b\n');
    uri = vscode.Uri.file(path.join(tmp, 'doc.md'));
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    await api._test.simulateWebviewMessage(uri, { type: 'ready' });
    await sleep(400);
  });
  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('page: title from the first heading, snippet from the first paragraph', async () => {
    const { info } = await ask({ type: 'getLinkInfo', href: 'notes/roadmap.md' }, 'linkInfo');
    assert.strictEqual(info.kind, 'page');
    assert.strictEqual(info.exists, true);
    assert.strictEqual(info.title, 'Q4 Roadmap');
    assert.strictEqual(info.snippet, 'Billing ships in November.');
    assert.ok(info.detail?.endsWith('notes/roadmap.md'), info.detail);
  });

  it('web, anchor, mail and other files', async () => {
    assert.strictEqual((await ask({ type: 'getLinkInfo', href: 'https://example.com/x?y=1' }, 'linkInfo')).info.title, 'example.com');
    assert.strictEqual((await ask({ type: 'getLinkInfo', href: '#intro' }, 'linkInfo')).info.kind, 'anchor');
    assert.strictEqual((await ask({ type: 'getLinkInfo', href: 'mailto:a@b.co' }, 'linkInfo')).info.kind, 'mail');
    const f = (await ask({ type: 'getLinkInfo', href: 'data.csv' }, 'linkInfo')).info;
    assert.strictEqual(f.kind, 'file');
    assert.strictEqual(f.exists, true);
  });

  it('uses the saved Markdown editor for links and falls back when a preferred editor is missing', async () => {
    const workbench = vscode.workspace.getConfiguration('workbench');
    const mdEditor = vscode.workspace.getConfiguration('mdEditor');
    const global = vscode.ConfigurationTarget.Global;
    const previous = workbench.inspect<Record<string, string>>('editorAssociations')?.globalValue;
    const openByDefault = mdEditor.inspect('openByDefault')?.globalValue;
    const openRoadmap = () => api._test.simulateWebviewMessage(uri, { type: 'openLink', href: 'notes/roadmap.md' });
    const activeInput = () => vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const preview = 'vscode.markdown.preview.editor';
    const contributed = vscode.extensions.getExtension('vscode.markdown-language-features')?.packageJSON?.contributes?.customEditors;
    const hasPreview = Array.isArray(contributed) && contributed.some((editor: { viewType: string }) => editor.viewType === preview);
    const missingEditor = 'test.unavailableMarkdownEditor';
    const saved = hasPreview ? preview : missingEditor;
    try {
      await workbench.update('editorAssociations', { ...previous, '*.md': saved }, global);
      await mdEditor.update('openByDefault', true, global);
      await sleep(150);
      await openRoadmap();
      const preferred = activeInput();
      if (hasPreview) {
        assert.ok(preferred instanceof vscode.TabInputCustom && preferred.viewType === preview);
      } else {
        assert.ok(preferred instanceof vscode.TabInputText);
      }
      assert.equal(vscode.workspace.getConfiguration('workbench').inspect<Record<string, string>>('editorAssociations')?.globalValue?.['*.md'], saved);
      assert.ok(preferred.uri.path.endsWith('/notes/roadmap.md'));
      await vscode.window.tabGroups.close(vscode.window.tabGroups.activeTabGroup.activeTab!);

      await workbench.update('editorAssociations', {
        ...previous, '*.md': 'mdEditor.word', '**/*.md': missingEditor,
      }, global);
      await openRoadmap();
      const fallback = activeInput();
      assert.ok(fallback instanceof vscode.TabInputCustom && fallback.uri.path.endsWith('/notes/roadmap.md'));
      assert.equal(fallback.viewType, 'mdEditor.word');
    } finally {
      await mdEditor.update('openByDefault', openByDefault, global);
      await workbench.update('editorAssociations', previous, global);
    }
  });

  it('missing page: exists=false with the closest names as suggestions', async () => {
    const { info } = await ask({ type: 'getLinkInfo', href: 'notes/billing-svc.md' }, 'linkInfo');
    assert.strictEqual(info.exists, false);
    assert.ok(info.suggestions);
    assert.ok(info.suggestions.some((s) => s.title === 'billing-service'), JSON.stringify(info));
    assert.ok(info.suggestions.length <= 3);
  });

  it('checkLinks returns only missing local targets and never touches the disk', async () => {
    const hrefs = ['notes/roadmap.md', 'notes/nope.md', 'https://example.com/missing', '#x', 'mailto:a@b.co', 'data.csv', 'gone.png'];
    const { missing } = await ask({ type: 'checkLinks', hrefs }, 'linksChecked');
    assert.deepStrictEqual(missing.sort(), ['gone.png', 'notes/nope.md']);
    assert.ok(!fs.existsSync(path.join(tmp, 'notes/nope.md')));
    assert.ok(!vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString())?.isDirty);
  });
});
