// Dirty working copies, disk notices, and opt-in actions in the real VS Code workbench.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { RespondToDiskChange } from '../../src/protocol';
import type { TestApi } from './helpers.cjs';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, reason: string) {
  for (let i = 0; i < 160; i++) {
    if (check()) return;
    await sleep(50);
  }
  assert.ok(check(), reason);
}

describe('Disk merge', () => {
  let dir: string, api: TestApi;
  const docs: vscode.TextDocument[] = [];
  const calls: { command: string; args: unknown[] }[] = [];
  const execute = vscode.commands.executeCommand;
  const base = '# Page\n\nOriginal text\n';

  async function open(name: string, contents: string | Buffer = base) {
    const uri = vscode.Uri.file(path.join(dir, name));
    await fs.writeFile(uri.fsPath, contents);
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word', { preview: false });
    const doc = await vscode.workspace.openTextDocument(uri);
    docs.push(doc);
    await until(() => !!api._test.lastPosted(uri, 'update'), 'visual editor is ready');
    return doc;
  }

  async function edit(doc: vscode.TextDocument, markdown: string) {
    await api._test.simulateWebviewMessage(doc.uri, { type: 'edit', markdown, baseVersion: doc.version });
    assert.equal(doc.getText(), markdown);
    assert.equal(doc.isDirty, true);
  }

  async function writeDisk(doc: vscode.TextDocument, disk: string | Buffer, count = 1) {
    await fs.writeFile(doc.uri.fsPath, disk);
    await until(() => api._test.lastPosted(doc.uri, 'diskChange')?.count === count, 'dirty editor received a disk notice');
  }

  async function respond(doc: vscode.TextDocument, action: RespondToDiskChange['action'], notice?: number) {
    const banner = api._test.lastPosted(doc.uri, 'diskChange');
    assert.ok(banner?.count);
    await api._test.simulateWebviewMessage(doc.uri, {
      type: 'respondToDiskChange', action, notice: notice ?? banner.notice, baseVersion: doc.version,
    });
  }

  async function overwriteFixtures(dirty: vscode.TextDocument[]) {
    if (!dirty.length) return;
    // Simulate choosing Overwrite only for cleanup of the isolated fixture buffers.
    const files = vscode.workspace.getConfiguration('files');
    const setting = 'saveConflictResolution', previous = files.inspect<string>(setting)?.globalValue;
    const target = vscode.ConfigurationTarget.Global;
    await files.update(setting, 'overwriteFileOnDisk', target);
    try {
      for (const doc of dirty) assert.equal(await doc.save(), true);
    } finally { await files.update(setting, previous, target); }
  }

  beforeEach(async () => {
    api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate();
    const root = process.env.MD_MERGE_SCRATCH ?? os.tmpdir();
    await fs.mkdir(root, { recursive: true });
    dir = await fs.realpath(await fs.mkdtemp(path.join(root, 'disk-merge-')));
    calls.length = 0;
    vscode.commands.executeCommand = <T,>(command: string, ...args: unknown[]): Thenable<T> => {
      calls.push({ command, args });
      assert.doesNotMatch(JSON.stringify({ command, args }), /workbench\.action\.[\w.]*revert/i);
      return execute<T>(command, ...args);
    };
  });

  afterEach(async () => {
    try {
      assert.ok(calls.every(({ command, args }) => !/workbench\.action\.[\w.]*revert/i.test(JSON.stringify({ command, args }))));
    } finally {
      vscode.commands.executeCommand = execute;
      await overwriteFixtures(docs.splice(0).filter(doc => !doc.isClosed && doc.isDirty));
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('coalesces revisions in a background editor and changes the buffer only on Merge', async () => {
    const doc = await open('disjoint.md');
    const saved = base.replace('Page', 'Saved heading');
    await edit(doc, saved);
    assert.equal(await doc.save(), true);
    const mine = saved.replace('Saved heading', 'My heading');
    await edit(doc, mine);
    const foreground = await open('foreground.md');
    await edit(foreground, 'Other unsaved draft');
    const observed: string[] = [];
    const sub = vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document === doc && e.contentChanges.length) observed.push(doc.getText());
    });
    try {
      await writeDisk(doc, saved.replace('Original text', 'First external edit'));
      const first = api._test.lastPosted(doc.uri, 'diskChange')!;
      const external = saved.replace('Original text', 'Second external edit');
      const replacement = path.join(dir, 'atomic.tmp');
      await fs.writeFile(replacement, external);
      await fs.rename(replacement, doc.uri.fsPath);
      await until(() => api._test.lastPosted(doc.uri, 'diskChange')?.count === 2, 'new disk revision was coalesced');
      assert.equal(doc.getText(), mine);
      await vscode.commands.executeCommand('vscode.openWith', doc.uri, 'mdEditor.word');
      await respond(doc, 'merge', first.notice);
      assert.equal(doc.getText(), mine);
      assert.deepEqual(observed, []);
      await respond(doc, 'merge');
      const merged = external.replace('Saved heading', 'My heading');
      assert.deepEqual(observed, [merged]);
      assert.equal(doc.getText(), merged);
      assert.equal(doc.isDirty, true);
      assert.equal(api._test.lastPosted(doc.uri, 'diskChange')?.count, 0);
      assert.equal(api._test.lastPosted(doc.uri, 'update')?.markdown, merged);
      assert.equal(api._test.lastPosted(doc.uri, 'diskMerge')?.cards.length, 0);
      assert.equal(await fs.readFile(doc.uri.fsPath, 'utf8'), external);
      assert.equal(foreground.getText(), 'Other unsaved draft');
      assert.equal(foreground.isDirty, true);
    } finally { sub.dispose(); }
  });

  it('keeps overlapping alternatives until the user resolves them, including after reopening', async () => {
    const doc = await open('conflict.md'), mine = base.replace('Page', 'Mine'), disk = base.replace('Page', 'External');
    await edit(doc, mine);
    await writeDisk(doc, disk);
    assert.equal(doc.getText(), mine);
    assert.equal(api._test.lastPosted(doc.uri, 'diskMerge'), undefined);
    await respond(doc, 'merge');
    assert.equal(doc.getText(), disk);
    assert.equal(doc.isDirty, true);
    await overwriteFixtures([doc]);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await vscode.commands.executeCommand('vscode.openWith', doc.uri, 'mdEditor.word');
    await until(() => api._test.lastPosted(doc.uri, 'diskMerge')?.cards.length === 1, 'saved conflict was restored');
    const reopened = await vscode.workspace.openTextDocument(doc.uri);
    docs.push(reopened);
    const message = api._test.lastPosted(doc.uri, 'diskMerge')!;
    const [card] = message.cards;
    assert.equal(card.mine, '# Mine\n');
    assert.equal(card.external, '# External\n');
    const request = { type: 'resolveMerge', version: message.version, id: card.id, choice: 'both' } as const;
    await api._test.simulateWebviewMessage(reopened.uri, { ...request, version: message.version - 1 });
    assert.equal(reopened.getText(), disk);
    await api._test.simulateWebviewMessage(reopened.uri, request);
    assert.match(reopened.getText(), /# Mine\n# External/);
    assert.equal(api._test.lastPosted(doc.uri, 'diskMerge')?.cards.length, 0);
  });

  it('opens a native diff of the disk snapshot and the live unsaved buffer', async () => {
    const doc = await open('Space & notes.md');
    const mine = base.replace('Page', 'My heading'), disk = base.replace('Original text', 'External paragraph');
    await edit(doc, mine);
    await writeDisk(doc, disk);
    await respond(doc, 'compare');
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.ok(tab?.input instanceof vscode.TabInputTextDiff);
    const { original, modified } = tab.input;
    assert.equal(tab.label, 'Space & notes.md on disk ↔ unsaved');
    assert.equal(modified.toString(), doc.uri.toString());
    assert.equal((await vscode.workspace.openTextDocument(original)).getText(), disk);
    assert.notEqual(vscode.workspace.fs.isWritableFileSystem(original.scheme), true);
    assert.equal(doc.getText(), mine);
    assert.equal(doc.isDirty, true);
    assert.equal(api._test.lastPosted(doc.uri, 'diskChange')?.count, 1);
    assert.equal(calls.filter(call => call.command === 'vscode.diff').length, 1);
  });

  it('dismisses with Keep mine and close, then shows a new notice for a later disk edit', async () => {
    const doc = await open('dismiss.md');
    const mine = base.replace('Page', 'Mine'), disk = base + '\nExternal paragraph\n';
    await edit(doc, mine);
    await writeDisk(doc, disk);
    await respond(doc, 'keepMine');
    assert.equal(api._test.lastPosted(doc.uri, 'diskChange')?.count, 0);
    assert.equal(doc.getText(), mine);
    assert.equal(doc.isDirty, true);
    assert.equal(await fs.readFile(doc.uri.fsPath, 'utf8'), disk);
    await writeDisk(doc, disk + '\nAnother change\n');
    await respond(doc, 'close');
    assert.equal(api._test.lastPosted(doc.uri, 'diskChange')?.count, 0);
    assert.equal(doc.getText(), mine);
    assert.equal(api._test.lastPosted(doc.uri, 'diskMerge'), undefined);
  });

  it('preserves UTF-16LE BOM and CRLF, and undoes the merge in one edit', async () => {
    const bytes = (s: string) => Buffer.from('\ufeff' + s, 'utf16le');
    const original = 'Title\r\n\r\nRésumé\r\n';
    const doc = await open('encoded.md', bytes(original));
    const mine = original.replace('Title', '私の見出し'), disk = original.replace('Résumé', 'External note');
    const merged = disk.replace('Title', '私の見出し');
    await edit(doc, mine);
    await writeDisk(doc, bytes(disk));
    await respond(doc, 'merge');
    assert.equal(doc.getText(), merged);
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside });
    await until(() => vscode.window.activeTextEditor?.document === doc, 'native editor has focus');
    await vscode.commands.executeCommand('undo');
    await until(() => doc.getText() === mine, 'undo restored the unsaved draft');
    await vscode.commands.executeCommand('redo');
    await until(() => doc.getText() === merged, 'redo restored the merge');
    await overwriteFixtures([doc]);
    assert.deepEqual(await fs.readFile(doc.uri.fsPath), bytes(merged));
  });

  it('leaves clean documents to the native reload and posts the external update for the flash', async () => {
    const doc = await open('clean.md');
    const external = base + '\nExternal paragraph\n';
    await fs.writeFile(doc.uri.fsPath, external);
    await until(() => api._test.lastPosted(doc.uri, 'update')?.markdown === external, 'visual editor received the clean reload');
    assert.equal(doc.getText(), external);
    assert.equal(doc.isDirty, false);
    assert.equal(api._test.lastPosted(doc.uri, 'update')?.external, true);
    assert.equal(api._test.lastPosted(doc.uri, 'diskChange'), undefined);
  });
});
