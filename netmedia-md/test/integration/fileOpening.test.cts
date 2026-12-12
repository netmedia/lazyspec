// Exercise the shared opener from a real custom editor and the built-in Markdown preview route.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vscode from 'vscode';
import type { TestApi } from './helpers.cjs';

const https = 'https://example.test/notes%2Fweekly?q=work%26log#today';

function recordOpens() {
  const external: (vscode.Uri | string)[] = [];
  const text: (vscode.Uri | undefined)[] = [];
  const revealed: vscode.Uri[] = [];
  const errors: string[] = [];
  const info: string[] = [];
  const originals = {
    external: vscode.env.openExternal,
    text: vscode.workspace.openTextDocument,
    command: vscode.commands.executeCommand,
    error: vscode.window.showErrorMessage,
    info: vscode.window.showInformationMessage,
  };
  vscode.env.openExternal = async target => { external.push(target); return true; };
  vscode.workspace.openTextDocument = ((...args: [vscode.Uri]) => {
    text.push(args[0]);
    return Reflect.apply(originals.text, vscode.workspace, args);
  }) as typeof vscode.workspace.openTextDocument;
  vscode.commands.executeCommand = <T,>(command: string, ...args: unknown[]): Thenable<T> => {
    if (command !== 'revealFileInOS') return originals.command(command, ...args);
    revealed.push(args[0] as vscode.Uri);
    return Promise.resolve(undefined as T);
  };
  vscode.window.showErrorMessage = async (message: string) => { errors.push(message); return undefined; };
  vscode.window.showInformationMessage = async (message: string) => { info.push(message); return undefined; };
  return {
    external, text, revealed, errors, info,
    restore() {
      vscode.env.openExternal = originals.external;
      vscode.workspace.openTextDocument = originals.text;
      vscode.commands.executeCommand = originals.command;
      vscode.window.showErrorMessage = originals.error;
      vscode.window.showInformationMessage = originals.info;
    },
  };
}

function previewRoute(href: string, source?: vscode.Uri): vscode.Uri {
  const fragment = source ? '#' + encodeURIComponent(source.toString()) : '';
  return vscode.Uri.parse(`${vscode.env.uriScheme}://netmedia.md/open?u=${encodeURIComponent(href)}${fragment}`);
}

describe('Local and web link routing', () => {
  let api: TestApi;
  let tmp: string;

  before(async () => { api = await vscode.extensions.getExtension<TestApi>('netmedia.md')!.activate(); });
  beforeEach(() => { tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-open-'))); });
  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function openFixture(file: string) {
    const uri = vscode.Uri.file(file);
    await vscode.commands.executeCommand('vscode.openWith', uri, 'mdEditor.word', { preview: false });
    await api._test.simulateWebviewMessage(uri, { type: 'ready' });
    return uri;
  }

  it('uses the same file, folder, executable and missing-file handling from both entry points', async () => {
    const files = ['photo.png', 'photo.jpg', 'animation.gif', 'icon.svg', 'camera.heic', 'file.pdf',
      'table.xlsx', 'table.xls', 'table.csv', 'letter.docx', 'letter.doc', 'slides.pptx', 'slides.key',
      'letter.pages', 'table.numbers', 'archive.zip', 'sample.unknown-extension', 'Space & percent %.png'];
    const executables = ['Example.app', ...'command sh zsh bash tool pkg mpkg dmg exe bat ps1 jar'.split(' ').map(ext => 'run.' + ext)];
    const texts = ['note.txt', 'code.ts', 'code.py', 'code.js', 'Makefile', 'Dockerfile.sample', 'config.sampleconfig'];
    for (const name of [...files, ...executables.slice(1), ...texts]) fs.writeFileSync(path.join(tmp, name), 'inert fixture\n');
    fs.mkdirSync(path.join(tmp, 'Example.app'));
    fs.mkdirSync(path.join(tmp, 'A Folder'));
    if (process.platform !== 'win32') {
      fs.writeFileSync(path.join(tmp, 'runner'), 'inert fixture\n', { mode: 0o700 });
      fs.symlinkSync('runner', path.join(tmp, 'alias.txt'));
      executables.push('runner', 'alias.txt');
    }
    const sourcePath = path.join(tmp, 'docs', 'routing.md');
    fs.mkdirSync(path.dirname(sourcePath));
    fs.writeFileSync(sourcePath, '# Routing\n');
    const uri = await openFixture(sourcePath);
    const target = (name: string) => vscode.Uri.file(path.join(tmp, name));
    const config = vscode.workspace.getConfiguration('files');
    const previous = config.inspect<Record<string, string>>('associations')?.globalValue;
    const global = vscode.ConfigurationTarget.Global;
    const recorded = recordOpens();
    try {
      await config.update('associations', { ...previous, '*.sampleconfig': 'ini', '*.csv': 'plaintext' }, global);
      for (const open of [
        (href: string) => api._test.simulateWebviewMessage(uri, { type: 'openLink', href }),
        (href: string) => api._test.handleUri(previewRoute(href, /^[a-z]+:/i.test(href) && !href.startsWith('file:') ? undefined : uri)),
      ]) {
        for (const name of files) await open('../' + encodeURIComponent(name));
        await open('../A Folder/');
        await open(target('file.pdf').path);
        await open(target('table.xlsx').toString());
        await open(https);
        for (const name of texts) await open('../' + name);
        for (const name of executables) await open('../' + encodeURIComponent(name));
        await open('../missing%20file.pdf');

        const external = recorded.external.splice(0);
        assert.ok(external.slice(0, -1).every(value => typeof value !== 'string' && value.scheme === 'file'));
        assert.deepEqual(external.map(value => value.toString()),
          [...files, 'A Folder', 'file.pdf', 'table.xlsx'].map(name => target(name).toString()).concat(https));
        assert.deepEqual(recorded.text.splice(0).map(value => value?.toString()), texts.map(name => target(name).toString()));
        assert.deepEqual(recorded.revealed.splice(0).map(value => value.toString()), executables.map(name => target(name).toString()));
        assert.deepEqual(recorded.errors.splice(0), [`Linked file or folder not found: ${target('missing file.pdf').fsPath}`]);
        assert.equal(recorded.info.splice(0).length, executables.length);
      }
    } finally {
      recorded.restore();
      await config.update('associations', previous, global);
    }
  });

  const liveFixture = process.env.MD_TEST_LINK_FIXTURE;
  if (liveFixture) it('opens the supplied Markdown fixture and captures the real preview routes', async () => {
    const uri = await openFixture(liveFixture);
    const document = await vscode.workspace.openTextDocument(uri);
    const html = await vscode.commands.executeCommand<string>('markdown.api.render', document);
    assert.ok(html);
    const previewLinks = [...html.matchAll(/<a href="([^"]+)"/g)].map(([, href]) => href);
    const hrefs = ['Sample image.png', 'Sample%20document.pdf', 'Sample.xlsx', 'Sample.docx', 'Project%20Folder/', https, 'Notes.txt'];
    assert.equal(previewLinks.length, hrefs.length + 1);
    assert.equal(previewLinks.at(-1), '#in-this-page');
    const file = (name: string) => vscode.Uri.file(fs.realpathSync(path.join(path.dirname(liveFixture), name)));
    const expected = ['Sample image.png', 'Sample document.pdf', 'Sample.xlsx', 'Sample.docx', 'Project Folder']
      .map(name => file(name).toString()).concat(https);
    const recorded = recordOpens();
    try {
      for (const href of hrefs) await api._test.simulateWebviewMessage(uri, { type: 'openLink', href });
      assert.deepEqual(recorded.external.splice(0).map(value => value.toString()), expected);
      assert.deepEqual(recorded.text.splice(0).map(value => value?.toString()), [file('Notes.txt').toString()]);
      for (const href of previewLinks.slice(0, -1)) await api._test.handleUri(vscode.Uri.parse(href));
      assert.deepEqual(recorded.external.splice(0).map(value => value.toString()), expected);
      assert.deepEqual(recorded.text.splice(0).map(value => value?.toString()), [file('Notes.txt').toString()]);
      const homeRelative = path.relative(os.homedir(), file('Sample image.png').fsPath).split(path.sep).join('/');
      await api._test.simulateWebviewMessage(uri, { type: 'openLink', href: '~/' + homeRelative });
      assert.deepEqual(recorded.external.map(value => value.toString()), [expected[0]]);
      assert.deepEqual(recorded.errors, []);
      assert.deepEqual(recorded.revealed, []);
    } finally { recorded.restore(); }
  });
});
