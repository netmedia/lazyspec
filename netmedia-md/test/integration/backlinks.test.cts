// Verify that the host finds a backlink without touching the open document.
import assert from 'node:assert/strict';
import vscode from 'vscode';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import type { TestApi } from './helpers.cjs';

it('lists a backlink from a sibling document without changing the target', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-bl-'));
  try {
    fs.writeFileSync(path.join(dir, 'target.md'), '# Target\n');
    fs.writeFileSync(path.join(dir, 'source.md'), '# Source page\n\nSee [the target](target.md) for details.\n');
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(dir, 'target.md')));
    const before = doc.getText();
    const ext = vscode.extensions.getExtension<TestApi>('netmedia.md');
    assert.ok(ext);
    const api = await ext.activate();
    const links = await api._test.backlinks(doc);
    assert.strictEqual(links.length, 1);
    assert.strictEqual(links[0].title, 'Source page');
    assert.strictEqual(links[0].href, 'source.md');
    assert.ok(links[0].snippet.includes('the target'));
    assert.strictEqual(doc.getText(), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
