// Send a line reference to the focused Claude Code composer without opening a source tab.
import type * as vscode from 'vscode';
import { formatClaudeReference } from './claudeRef';

type MentionHost = Pick<typeof vscode, 'window' | 'env'>;

export const CLAUDE_FOCUS_COMMAND = 'claude-vscode.focus';
export const CLAUDE_PASTE_COMMAND = 'editor.action.clipboardPasteAction';

// Claude dispatches its focus message asynchronously, and VS Code forwards paste
// to the webview renderer without awaiting the DOM paste event.
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 250));

export async function insertClaudeMention(path: string, from: number, to: number,
    panel: vscode.WebviewPanel, host: MentionHost, execute: (command: string) => Thenable<unknown>): Promise<void> {
  if (!path) throw new Error('No workspace-relative path for this file');
  if (!panel.active) throw new Error('Word View is no longer active');
  if (/[#"]/.test(path))
    throw new Error('Claude Code cannot reference paths containing # or double quotes');
  // Claude's focus command also inserts any active native selection. Never
  // change a native editor's selection or send an unrelated mention.
  if (host.window.activeTextEditor) throw new Error('Word View is no longer active');
  const reference = formatClaudeReference(path, from, to);
  const text = (/\s/.test(path) ? '@"' + reference.slice(1) + '"' : reference) + ' ';
  await execute(CLAUDE_FOCUS_COMMAND);
  await settle();
  if (host.window.activeTextEditor) throw new Error('Claude Code did not take focus');
  const clipboard = host.env.clipboard;
  const previous = await clipboard.readText();
  try {
    await clipboard.writeText(text);
    await execute(CLAUDE_PASTE_COMMAND);
    await settle();
  } finally {
    // Do not overwrite a newer copy made while the paste was in flight.
    if (await clipboard.readText() === text) await clipboard.writeText(previous);
  }
}
