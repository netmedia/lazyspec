// VS Code side of Croatian proofreading: the `mdEditor.croat.*` settings (enabled, path, live), "is croat usable" (enabled + binary exists),
// the `mdEditor.croatAvailable` context key, and the one lazily started CroatClient per window (killed on deactivate).
import * as vscode from 'vscode';
import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { CroatClient, croatOffered, expandHome } from './croat';
import type { CroatLiveItem, CroatLiveResult, CroatResult } from '../protocol';

const DEFAULT_PATH = '~/.local/bin/croat';
let client: CroatClient | undefined;
let clientPath = '';
let available = false;

/** Absolute path from the setting (machine scope: a workspace cannot point it at its own binary). */
function configuredPath(): string {
  const v = vscode.workspace.getConfiguration('mdEditor.croat').get<string>('path', DEFAULT_PATH).trim();
  return expandHome(v || DEFAULT_PATH, homedir());
}

function usable(p: string): boolean {
  try { accessSync(p, constants.X_OK); return statSync(p).isFile(); } catch { return false; }
}

/** Re-evaluate the settings and the file system; returns whether the webviews should offer croat. */
export function refreshCroat(): boolean {
  const enabled = vscode.workspace.getConfiguration('mdEditor.croat').get<boolean>('enabled', true);
  const p = configuredPath();
  available = croatOffered(enabled, usable(p));
  if (client && (!available || clientPath !== p)) disposeCroat(); // disabled or repointed: stop the old process
  void vscode.commands.executeCommand('setContext', 'mdEditor.croatAvailable', available);
  return available;
}

export const croatAvailable = () => available;

/** Live proofreading while typing (`mdEditor.croat.live`, on by default); only meaningful while croat is available. */
export const croatLive = () => vscode.workspace.getConfiguration('mdEditor.croat').get<boolean>('live', true);

/** True once a client exists (its process is spawned on its first request): the test API checks nothing ran. */
export const croatStarted = () => client !== undefined;

function shared(): CroatClient {
  if (!client) { clientPath = configuredPath(); client = new CroatClient({ path: clientPath }); }
  return client;
}

/** Proofread `text` with the shared client (spawned on first use). */
export const croatCheck = (text: string, signal: AbortSignal): Promise<CroatResult> => shared().check(text, signal);

/** Live mode: several blocks in one croat batch. */
export const croatCheckBatch = (items: CroatLiveItem[], signal: AbortSignal): Promise<CroatLiveResult[]> => shared().checkBatch(items, signal);

export function disposeCroat() {
  client?.dispose();
  client = undefined;
}
