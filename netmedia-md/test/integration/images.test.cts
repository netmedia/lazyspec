// Host integration tests for image management (imageAction, listImages, unused-image scan).
// Dialogs are stubbed by temporarily replacing the vscode.window functions.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { ImageAction } from '../../src/protocol';
import type { TestApi } from './helpers.cjs';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('Word view images', () => {
  let tmp: string, api: TestApi, uri: vscode.Uri, req = 0;
  const stubs: (() => void)[] = [];
  type Dialogs = {
    showInputBox: (options: vscode.InputBoxOptions) => Promise<string | undefined>;
    showWarningMessage: (message: string, ...options: [opts?: vscode.MessageOptions, ...items: string[]]) => Promise<string | undefined>;
    showErrorMessage: (message: string) => Promise<string | undefined>;
  };
  const stub = <K extends keyof Dialogs>(name: K, fn: Dialogs[K]) => {
    const orig = vscode.window[name];
    stubs.push(() => { Object.assign(vscode.window, { [name]: orig }); });
    Object.assign(vscode.window, { [name]: fn });
  };
  const write = (rel: string, data: string | Buffer) => { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), data); };
  const act = async (action: ImageAction, src: string) => {
    const requestId = ++req;
    await api._test.simulateWebviewMessage(uri, { type: 'imageAction', requestId, action, src });
    const r = api._test.lastPosted(uri);
    assert.ok(r);
    assert.strictEqual(r.type, 'imageResult');
    assert.strictEqual(r.requestId, requestId);
    assert.strictEqual(r.action, action);
    return r;
  };

  before(async () => {
    // never move test files into the user's real Trash
    (await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate())._test.setUseTrash(false);
    api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
  });
  beforeEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-img-')));
    write('doc.md', '# Doc\n\n![Pic](assets/pic.png)\n\n<img src="assets/raw.png" width="40">\n\n![ref][r]\n\n[r]: assets/ref.png\n\n![l](assets/linked.png) [download](./assets/linked.png)\n');
    for (const f of ['assets/pic.png', 'assets/raw.png', 'assets/ref.png', 'assets/unused.png', 'assets/shared.png', 'top.png', 'assets/deep/far.png', 'assets/linked.png', 'web/src/assets/logo.png', 'wiki/assets/emb.png', 'wiki/assets/orphan.png']) write(f, PNG);
    write('wiki/page.md', 'Embed ![[emb.png|200]]\n');
    write('notes.txt', 'not an image');
    write('notes/other.md', 'See ![s](../assets/shared.png)\n');
    uri = vscode.Uri.file(path.join(tmp, 'doc.md'));
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word');
    await api._test.simulateWebviewMessage(uri, { type: 'ready' });
    await sleep(400);
  });
  afterEach(async () => {
    while (stubs.length) stubs.pop()?.();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('open: opens the image in VS Code', async () => {
    const r = await act('open', 'assets/pic.png');
    assert.ok(!r.cancelled);
    await sleep(300);
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs)
      .flatMap(({ input }) => input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom ? [input.uri.fsPath] : []);
    assert.ok(tabs.includes(path.join(tmp, 'assets/pic.png')), tabs.join());
  });

  it('copyPath: copies the path', async () => {
    await vscode.env.clipboard.writeText('');
    const r = await act('copyPath', './assets/pic.png?v=2#x');
    assert.ok(!r.cancelled);
    assert.ok((await vscode.env.clipboard.readText()).endsWith(path.join('assets', 'pic.png')));
  });

  it('refuses schemes and paths outside the workspace / document folder', async () => {
    stub('showWarningMessage', async () => undefined);
    for (const src of ['https://example.com/x.png', 'file:///etc/hosts', '../../../../etc/hosts', '/etc/hosts', 'command:workbench.action.quit']) {
      assert.strictEqual((await act('open', src)).cancelled, true, src);
    }
  });

  it('rename: validates the name, renames on disk and returns the new src', async () => {
    let validate: vscode.InputBoxOptions['validateInput'];
    stub('showInputBox', async (o) => { validate = o.validateInput; assert.strictEqual(o.value, 'pic.png'); return 'new name.png'; });
    const r = await act('rename', 'assets/pic.png');
    assert.strictEqual(r.src, 'assets/new%20name.png');
    assert.ok(fs.existsSync(path.join(tmp, 'assets/new name.png')));
    assert.ok(!fs.existsSync(path.join(tmp, 'assets/pic.png')));
    assert.ok(validate);
    assert.ok(validate('x.jpg'), 'extension change rejected');
    assert.ok(validate('a/b.png'), 'separator rejected');
    assert.ok(validate('..png') || validate('.png'), 'leading dot rejected');
    assert.strictEqual(validate('ok.png'), undefined);
  });

  it('rename: refuses to overwrite and handles cancel', async () => {
    stub('showErrorMessage', async () => undefined);
    stub('showInputBox', async () => 'raw.png');
    assert.strictEqual((await act('rename', 'assets/pic.png')).cancelled, true);
    assert.ok(fs.existsSync(path.join(tmp, 'assets/pic.png')) && fs.existsSync(path.join(tmp, 'assets/raw.png')));
    vscode.window.showInputBox = async () => undefined;
    assert.strictEqual((await act('rename', 'assets/pic.png')).cancelled, true);
  });

  it('deleteFile: refused while another markdown file references it', async () => {
    const warnings: [string, [vscode.MessageOptions?, ...string[]]][] = [];
    stub('showWarningMessage', async (msg, ...rest) => { warnings.push([msg, rest]); return 'Delete'; });
    const r = await act('deleteFile', 'assets/shared.png');
    assert.strictEqual(r.cancelled, true);
    assert.ok(fs.existsSync(path.join(tmp, 'assets/shared.png')));
    assert.match(warnings[0][0], /other\.md/);
    assert.ok(!warnings.some(([, rest]) => rest[0]?.modal), 'no confirmation asked');
  });

  it('deleteFile: asks, then moves to the trash when only this document uses it', async () => {
    const asked: { msg: string; opts?: vscode.MessageOptions; items: string[] }[] = [];
    stub('showWarningMessage', async (msg, opts, ...items) => { asked.push({ msg, opts, items }); return 'Delete'; });
    const r = await act('deleteFile', 'assets/pic.png');
    assert.ok(!r.cancelled);
    assert.strictEqual(r.src, 'assets/pic.png');
    assert.strictEqual(asked.length, 1);
    assert.strictEqual(asked[0].opts?.modal, true);
    assert.deepStrictEqual(asked[0].items, ['Delete']);
    assert.ok(!fs.existsSync(path.join(tmp, 'assets/pic.png')));
  });

  it('deleteFile: Cancel keeps the file', async () => {
    stub('showWarningMessage', async () => undefined);
    assert.strictEqual((await act('deleteFile', 'assets/pic.png')).cancelled, true);
    assert.ok(fs.existsSync(path.join(tmp, 'assets/pic.png')));
  });

  it('listImages: images under the document folder, nearest first', async () => {
    await api._test.simulateWebviewMessage(uri, { type: 'listImages', requestId: 77 });
    const r = api._test.lastPosted(uri);
    assert.ok(r);
    assert.strictEqual(r.type, 'images');
    assert.strictEqual(r.requestId, 77);
    const details = r.images.map((i) => i.detail);
    assert.strictEqual(details[0], 'top.png');
    assert.strictEqual(details[details.length - 1], 'web/src/assets/logo.png'); // deepest last
    assert.ok(details.indexOf('assets/deep/far.png') > details.indexOf('assets/pic.png'));
    const pic = r.images.find((i) => i.detail === 'assets/pic.png');
    assert.ok(pic);
    assert.deepStrictEqual({ title: pic.title, href: pic.href, size: pic.size }, { title: 'pic.png', href: 'assets/pic.png', size: PNG.length });
    assert.ok(/^https?:|^vscode-/.test(pic.preview), pic.preview);
  });

  it('unused image scan: markdown, ref-style and <img src> references count; others are candidates', async () => {
    const found = (await api._test.unusedImages([vscode.Uri.file(tmp)])).map((u) => path.relative(tmp, u.fsPath)).sort();
    // web/src/assets has no markdown beside it: never a candidate; ![[emb.png|200]] counts as a use
    assert.deepStrictEqual(found, [path.join('assets', 'deep', 'far.png'), path.join('assets', 'unused.png'), path.join('wiki', 'assets', 'orphan.png')]);
  });

  it('deleteFile: refused while this document still links to it (link or reference definition)', async () => {
    const warnings: [string, [vscode.MessageOptions?, ...string[]]][] = [];
    stub('showWarningMessage', async (msg, ...rest) => { warnings.push([msg, rest]); return 'Delete'; });
    for (const src of ['assets/linked.png', 'assets/ref.png']) {
      assert.strictEqual((await act('deleteFile', src)).cancelled, true, src);
      assert.ok(fs.existsSync(path.join(tmp, src)), src);
    }
    assert.ok(warnings.every(([m, rest]) => /still links/.test(m) && !rest[0]?.modal), JSON.stringify(warnings));
    // only an <img src> image in this document: allowed (the webview removes the image nodes)
    assert.ok(!(await act('deleteFile', 'assets/raw.png')).cancelled);
    assert.ok(!fs.existsSync(path.join(tmp, 'assets/raw.png')));
  });

  it('rename / deleteFile refuse files that are not images', async () => {
    stub('showWarningMessage', async () => 'Delete');
    stub('showInputBox', async () => 'x.txt');
    assert.strictEqual((await act('deleteFile', 'notes.txt')).cancelled, true);
    assert.strictEqual((await act('rename', 'notes.txt')).cancelled, true);
    assert.ok(fs.existsSync(path.join(tmp, 'notes.txt')));
  });

  it('imageRefs extracts every reference form', () => {
    const refs = api._test.imageRefs('![a](x.png "t") [l](<y z.png>)\n[d]: ./r.png\n<img alt="" src=\'h.png\'> <IMG SRC=u.png>\n<source srcset="s1.png 1x, s2.png 2x">');
    assert.deepStrictEqual(refs, ['x.png', 'y z.png', './r.png', 'h.png', 'u.png', 's1.png', 's2.png']);
  });
});
