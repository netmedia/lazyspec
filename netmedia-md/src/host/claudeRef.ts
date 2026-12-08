// Source-line reference formatting, snapshot validation and AI chat delivery.
import type { TextDocument } from 'vscode';
import type { AiChat, WebviewMessage } from '../protocol';
import { ghostSourceHash } from '../shared/ghostSource';

type SourceRange = Extract<WebviewMessage, { type: 'copyClaudeReference' | 'sendSelectionToAi' }>;
type Result = { ok: boolean; message: string };

export function formatClaudeReference(path: string, from: number, to: number): string {
  return `@${path}#L${from}${from === to ? '' : '-L' + to}`;
}

export function resolveAiChat(value: unknown): AiChat {
  return value === 'copilot' || value === 'clipboard' ? value : 'claude-code';
}

function referenceError(document: TextDocument, { from, to, hash }: SourceRange, path: string | undefined): string | undefined {
  if (!path) return 'No workspace-relative path for this file';
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from ||
      to > document.lineCount || hash !== ghostSourceHash(document.getText()))
    return 'The source changed. Copy the reference again.';
}

export async function copyClaudeReference(document: TextDocument, message: SourceRange,
    path: string | undefined, writeText: (text: string) => Thenable<void>): Promise<Result> {
  const error = referenceError(document, message, path);
  if (error || !path) return { ok: false, message: error ?? 'No workspace-relative path for this file' };
  await writeText(formatClaudeReference(path, message.from, message.to));
  return { ok: true, message: 'Reference copied — paste it into Claude' };
}

interface AiDelivery {
  installed: (id: string) => boolean;
  execute: (command: string, ...args: unknown[]) => Thenable<unknown>;
  writeText: (text: string) => Thenable<void>;
  pasteShortcut: string;
  insertClaudeMention: (from: number, to: number) => Thenable<void>;
}

export async function sendSelectionToAi(document: TextDocument, message: SourceRange,
    path: string | undefined, destination: AiChat, delivery: AiDelivery): Promise<Result> {
  const error = referenceError(document, message, path);
  if (error || !path) return { ok: false, message: error ?? 'No workspace-relative path for this file' };
  const { from, to } = message;
  const reference = formatClaudeReference(path, from, to);
  if (destination === 'clipboard') {
    await delivery.writeText(reference);
    return { ok: true, message: 'Reference copied to clipboard' };
  }
  const claude = destination === 'claude-code';
  const name = claude ? 'Claude Code' : 'GitHub Copilot';
  if (!delivery.installed(claude ? 'anthropic.claude-code' : 'GitHub.copilot-chat')) {
    await delivery.writeText(reference);
    return { ok: true, message: `${name} is not installed — reference copied` };
  }
  if (claude) {
    try {
      await delivery.insertClaudeMention(from, to);
      return { ok: true, message: 'Reference added to Claude Code' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Could not add the reference to Claude Code' };
    }
  }
  try {
    await delivery.execute('workbench.action.chat.open', { query: `#file:${path}:${from}-${to} `, isPartialQuery: true });
    return { ok: true, message: 'Reference added to Copilot Chat' };
  } catch {
    // Older or unavailable Copilot chat commands still have a clipboard fallback.
  }
  await delivery.writeText(reference);
  try {
    await delivery.execute('workbench.action.chat.open');
    return { ok: true, message: `Reference copied — press ${delivery.pasteShortcut}` };
  } catch {
    return { ok: true, message: `${name} could not open — reference copied` };
  }
}
