// Reference formatting and source-snapshot validation at the clipboard boundary.
import { describe, expect, it, vi } from 'vitest';
import type { TextDocument } from 'vscode';
import { ghostSourceHash } from '../shared/ghostSource';
import { copyClaudeReference, formatClaudeReference, resolveAiChat, sendSelectionToAi } from './claudeRef';
import { webviewMessage } from './webviewMessage';

const writeText = vi.fn(async (_text: string) => {});

describe('Claude source reference', () => {
  it('formats one line or an inclusive range', () => {
    expect(formatClaudeReference('notes/a b.md', 5, 5)).toBe('@notes/a b.md#L5');
    expect(formatClaudeReference('notes/a b.md', 5, 12)).toBe('@notes/a b.md#L5-L12');
  });

  it('validates the request shape before dispatch', () => {
    const request = { type: 'copyClaudeReference', requestId: 1, from: 2, to: 3, hash: 42 };
    expect(webviewMessage(request)).toBe(true);
    expect(webviewMessage({ ...request, from: 0 })).toBe(false);
    expect(webviewMessage({ ...request, to: 1 })).toBe(false);
    expect(webviewMessage({ ...request, hash: 0x100000000 })).toBe(false);
    expect(webviewMessage({ ...request, requestId: '1' })).toBe(false);
  });

  it('copies a CRLF document range and rejects stale or out-of-bounds ranges', async () => {
    const source = 'one\r\ntwo\r\nthree\r\n';
    const document = { getText: () => source, lineCount: 4 } as TextDocument;
    const request = { type: 'copyClaudeReference' as const, requestId: 1, from: 2, to: 3, hash: ghostSourceHash(source) };
    expect(await copyClaudeReference(document, request, 'notes/a b.md', writeText)).toEqual({ ok: true, message: 'Reference copied — paste it into Claude' });
    expect(writeText).toHaveBeenCalledWith('@notes/a b.md#L2-L3');
    writeText.mockClear();
    expect((await copyClaudeReference(document, { ...request, hash: 0 }, 'notes/a b.md', writeText)).ok).toBe(false);
    expect((await copyClaudeReference(document, { ...request, to: 5 }, 'notes/a b.md', writeText)).ok).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });
});


describe('AI selection references', () => {
  const source = 'first\nsecond\nthird\n';
  const document = { getText: () => source, lineCount: 4 } as TextDocument;
  const request = { type: 'sendSelectionToAi' as const, from: 2, to: 3, hash: ghostSourceHash(source) };
  const delivery = (installed = true) => ({
    installed: vi.fn(() => installed),
    execute: vi.fn(async (_command: string, ..._args: unknown[]) => undefined),
    writeText: vi.fn(async (_text: string) => {}),
    pasteShortcut: '⌘V',
    insertClaudeMention: vi.fn(async (_from: number, _to: number) => {}),
  });

  it('defaults unknown settings to Claude Code', () => {
    expect(['claude-code', 'copilot', 'clipboard', undefined, 'other', null].map(resolveAiChat))
      .toEqual(['claude-code', 'copilot', 'clipboard', 'claude-code', 'claude-code', 'claude-code']);
  });

  it('validates the new range-only request', () => {
    expect(webviewMessage(request)).toBe(true);
    expect(webviewMessage({ ...request, from: 0 })).toBe(false);
    expect(webviewMessage({ ...request, to: 1 })).toBe(false);
    expect(webviewMessage({ ...request, hash: -1 })).toBe(false);
  });

  it('inserts the selected source lines directly into Claude Code', async () => {
    const host = delivery();
    expect(await sendSelectionToAi(document, request, 'notes/a.md', 'claude-code', host))
      .toEqual({ ok: true, message: 'Reference added to Claude Code' });
    expect(host.insertClaudeMention).toHaveBeenCalledExactlyOnceWith(2, 3);
    expect(host.writeText).not.toHaveBeenCalled();
    expect(host.execute).not.toHaveBeenCalled();
  });

  it('reports a failed Claude command without pretending it inserted a reference', async () => {
    const host = delivery();
    host.insertClaudeMention.mockRejectedValueOnce(new Error('unavailable'));
    expect(await sendSelectionToAi(document, request, 'notes/a.md', 'claude-code', host))
      .toEqual({ ok: false, message: 'unavailable' });
    expect(host.writeText).not.toHaveBeenCalled();
  });

  it('prefills rather than submits Copilot Chat', async () => {
    const host = delivery();
    await sendSelectionToAi(document, request, 'notes/a.md', 'copilot', host);
    expect(host.execute).toHaveBeenCalledExactlyOnceWith('workbench.action.chat.open',
      { query: '#file:notes/a.md:2-3 ', isPartialQuery: true });
    expect(host.writeText).not.toHaveBeenCalled();
  });

  it('copies when clipboard is selected or the requested extension is missing', async () => {
    for (const destination of ['clipboard', 'claude-code', 'copilot'] as const) {
      const host = delivery(false);
      const result = await sendSelectionToAi(document, request, 'notes/a.md', destination, host);
      expect(result.ok).toBe(true);
      if (destination !== 'clipboard') expect(result.message).toContain('not installed');
      expect(host.writeText).toHaveBeenCalledExactlyOnceWith('@notes/a.md#L2-L3');
      expect(host.execute).not.toHaveBeenCalled();
    }
  });

  it('does not call chat or clipboard for a stale or out-of-bounds range', async () => {
    const host = delivery();
    expect((await sendSelectionToAi(document, { ...request, hash: 0 }, 'notes/a.md', 'copilot', host)).ok).toBe(false);
    expect((await sendSelectionToAi(document, { ...request, to: 5 }, 'notes/a.md', 'clipboard', host)).ok).toBe(false);
    expect(host.execute).not.toHaveBeenCalled();
    expect(host.writeText).not.toHaveBeenCalled();
  });

  it('falls back to clipboard and focus if Copilot prefill fails', async () => {
    const host = delivery();
    host.execute.mockRejectedValueOnce(new Error('unavailable'));
    await sendSelectionToAi(document, request, 'notes/a.md', 'copilot', host);
    expect(host.writeText).toHaveBeenCalledExactlyOnceWith('@notes/a.md#L2-L3');
    expect(host.execute).toHaveBeenLastCalledWith('workbench.action.chat.open');
  });
});
