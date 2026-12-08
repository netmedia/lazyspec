// Runtime boundary and filesystem guardrail regression tests.
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { canCreateIn, readBoundedFile } from '../src/host/resourcePaths';
import { MAX_EDIT_BYTES, webviewMessage } from '../src/host/webviewMessage';

describe('host boundaries', () => {
  it('rejects malformed, unbounded and unknown webview requests', () => {
    expect(webviewMessage(null)).toBe(false);
    expect(webviewMessage({ type: 'compareOpenDocument' })).toBe(true);
    expect(webviewMessage({ type: 'changesSwitchCompare' })).toBe(true);
    expect(webviewMessage({ type: 'edit', markdown: '# Valid', baseVersion: 0, revision: 1 })).toBe(true);
    expect(webviewMessage({ type: 'edit', markdown: '# Valid', baseVersion: -1 })).toBe(false);
    expect(webviewMessage({ type: 'recoverDraft', markdown: 'é'.repeat(MAX_EDIT_BYTES / 2 + 1) })).toBe(false);
    expect(webviewMessage({ type: 'imageAction', src: 'image.jpg', requestId: 1, action: 'write' })).toBe(false);
    expect(webviewMessage({ type: 'savePageExport', kind: 'docx', nodes: {} })).toBe(false);
    expect(webviewMessage({ type: 'exportPdf', title: 'Title', html: '<p>Text</p>', warnings: { reducedGraphics: Infinity } })).toBe(false);
  });

  it('bounds reads and asset creation by real directory containment', async () => {
    const temp = await realpath(await mkdtemp(join(tmpdir(), 'netmedia-md-paths-')));
    try {
      const root = join(temp, 'workspace');
      const sibling = join(temp, 'workspace-other');
      await Promise.all([mkdir(root), mkdir(sibling)]);
      await Promise.all([writeFile(join(root, 'photo.png'), 'photo'), writeFile(join(sibling, 'secret.png'), 'private')]);
      await symlink(sibling, join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
      expect((await readBoundedFile(join(root, 'photo.png'), [root], 5))?.toString()).toBe('photo');
      expect(await readBoundedFile(join(root, 'photo.png'), [root], 4)).toBeUndefined();
      expect(await readBoundedFile(join(sibling, 'secret.png'), [root], 100)).toBeUndefined();
      expect(await readBoundedFile(join(root, 'alias', 'secret.png'), [root], 100)).toBeUndefined();
      expect(await canCreateIn(join(root, 'alias', 'nested'), root)).toBe(false);
      expect(await canCreateIn(join(root, 'assets', 'nested'), root)).toBe(true);
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });
});
