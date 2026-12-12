// Quiet Claude mention orchestration: focus, paste and clipboard restoration.
import { describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import { CLAUDE_FOCUS_COMMAND, CLAUDE_PASTE_COMMAND, insertClaudeMention } from './claudeMention';

function scenario() {
  let clipboard = 'original';
  const window = { activeTextEditor: undefined as vscode.TextEditor | undefined, showTextDocument: vi.fn() };
  const panel = { active: true, reveal: vi.fn() };
  const readText = vi.fn(async () => clipboard);
  const writeText = vi.fn(async (text: string) => { clipboard = text; });
  const host = { window, env: { clipboard: { readText, writeText } } } as unknown as Parameters<typeof insertClaudeMention>[4];
  const execute = vi.fn(async (command: string) => {
    if (command === CLAUDE_FOCUS_COMMAND) expect(clipboard).toBe('original');
    if (command === CLAUDE_PASTE_COMMAND) expect(clipboard).toBe('@note.md#L1-L3 ');
  });
  const insert = (path = 'note.md', from = 1, to = 3) => insertClaudeMention(path, from, to,
    panel as unknown as vscode.WebviewPanel, host, execute);
  return { window, panel, readText, writeText, execute, insert };
}

describe('quiet Claude mention', () => {
  it('focuses Claude, pastes the exact reference and restores the clipboard without touching tabs', async () => {
    const s = scenario();
    await s.insert();
    expect(s.execute.mock.calls).toEqual([[CLAUDE_FOCUS_COMMAND], [CLAUDE_PASTE_COMMAND]]);
    expect(s.writeText.mock.calls).toEqual([['@note.md#L1-L3 '], ['original']]);
    expect(s.window.showTextDocument).not.toHaveBeenCalled();
    expect(s.panel.reveal).not.toHaveBeenCalled();
  });

  it('quotes a path with spaces and supports a single source line', async () => {
    const s = scenario();
    s.execute.mockImplementation(async (command: string) => {
      if (command === CLAUDE_PASTE_COMMAND) expect(await s.readText()).toBe('@"my note.md#L4" ');
    });
    await s.insert('my note.md', 4, 4);
    expect(await s.readText()).toBe('original');
  });

  it('restores the clipboard when paste fails', async () => {
    const s = scenario();
    s.execute.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('paste failed'));
    await expect(s.insert()).rejects.toThrow('paste failed');
    expect(await s.readText()).toBe('original');
  });

  it('does not replace a newer copy made during paste', async () => {
    const s = scenario();
    s.execute.mockImplementation(async (command: string) => {
      if (command === CLAUDE_PASTE_COMMAND) await s.writeText('newer');
    });
    await s.insert();
    expect(await s.readText()).toBe('newer');
  });

  it('leaves the clipboard alone if focus fails or Word View is no longer active', async () => {
    const s = scenario();
    s.execute.mockRejectedValueOnce(new Error('focus failed'));
    await expect(s.insert()).rejects.toThrow('focus failed');
    s.panel.active = false;
    await expect(s.insert()).rejects.toThrow('Word View is no longer active');
    expect(s.writeText).not.toHaveBeenCalled();
    expect(s.execute).toHaveBeenCalledExactlyOnceWith(CLAUDE_FOCUS_COMMAND);
  });

  it('never pastes while a native text editor is active', async () => {
    const s = scenario();
    // Only presence is relevant: the host must not inspect or modify its selection.
    s.window.activeTextEditor = {} as vscode.TextEditor;
    await expect(s.insert()).rejects.toThrow('Word View is no longer active');
    expect(s.execute).not.toHaveBeenCalled();
    expect(s.writeText).not.toHaveBeenCalled();
  });

  it('rejects ambiguous mention paths before focusing Claude', async () => {
    const s = scenario();
    await expect(s.insert('my#note.md')).rejects.toThrow('cannot reference paths');
    expect(s.execute).not.toHaveBeenCalled();
    expect(s.writeText).not.toHaveBeenCalled();
  });
});
