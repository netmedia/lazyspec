// Native status bar, commands and configuration events for the active changes session.
import * as vscode from 'vscode';
import type { Changes } from './changes';

export const enabledSetting = 'mdEditor.trackChanges.enabled';
export const blameSetting = 'mdEditor.blame.enabled';
export const sourceSetting = 'mdEditor.trackChanges.source';
export const config = (document: vscode.TextDocument) => vscode.workspace.getConfiguration(undefined, document.uri);
export const enabled = (document: vscode.TextDocument) => config(document).get(enabledSetting, true);

let status: vscode.StatusBarItem | undefined;

export function updateChangesStatus(session: Changes | undefined) {
  const base = session?.base;
  const count = session?.count;
  const hasChanges = !!(session?.enabled && base?.text != null && count?.total);
  void vscode.commands.executeCommand('setContext', 'mdEditor.hasChanges', hasChanges);
  void vscode.commands.executeCommand('setContext', 'mdEditor.changesEnabled', !!session?.enabled);
  void vscode.commands.executeCommand('setContext', 'mdEditor.canAcceptChanges', hasChanges && base?.source !== 'save' && !base?.blocked);
  if (!session?.enabled || !base || (!hasChanges && !base.unavailable)) { status?.hide(); return; }
  status ??= vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right);
  status.command = base.sources.length > 1 ? 'mdEditor.changes.pickSource' : undefined;
  status.tooltip = base.unavailable?.detail;
  status.text = base.unavailable ? 'Changes: ' + base.unavailable.label.toLowerCase()
    : 'Changes ' + count!.current + '/' + count!.total + ' · vs ' + (base.source === 'head' ? 'HEAD' : base.label);
  status.show();
}

export async function toggleChanges(c: Changes) {
  if (c.forceEnabled) {
    c.forceEnabled = false;
    c.configure();
    if (!c.enabled) return;
  }
  const settings = config(c.document);
  const scope = settings.inspect<boolean>(enabledSetting);
  const target = scope?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder
    : scope?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  await settings.update(enabledSetting, !enabled(c.document), target);
}

export function registerChangesUi(active: () => Changes | undefined, sessions: () => Iterable<Changes>): vscode.Disposable {
  const toggle = () => {
    const session = active();
    if (session) return toggleChanges(session);
  };
  const subscriptions = [
    vscode.commands.registerCommand('mdEditor.changes.acceptAll', () => active()?.reviewAll('accept')),
    vscode.commands.registerCommand('mdEditor.changes.rejectAll', () => active()?.reviewAll('reject')),
    vscode.commands.registerCommand('mdEditor.changes.pickSource', () => active()?.pick()),
    vscode.commands.registerCommand('mdEditor.changes.previous', () => active()?.navigate(-1)),
    vscode.commands.registerCommand('mdEditor.changes.next', () => active()?.navigate(1)),
    vscode.commands.registerCommand('mdEditor.changes.sideBySide', () => active()?.compare()),
    vscode.commands.registerCommand('mdEditor.changes.toggle', toggle),
    vscode.commands.registerCommand('mdEditor.changes.hide', toggle),
    vscode.commands.registerCommand('mdEditor.changes.show', toggle),
    vscode.workspace.onDidChangeConfiguration(e => {
      for (const c of sessions()) {
        if (e.affectsConfiguration(enabledSetting, c.document.uri)) c.forceEnabled = false;
        if (e.affectsConfiguration(enabledSetting, c.document.uri) || e.affectsConfiguration(blameSetting, c.document.uri)) c.configure();
        if (e.affectsConfiguration(sourceSetting, c.document.uri)) c.resetSource();
        if (e.affectsConfiguration('git.enabled', c.document.uri)) c.retryDiscovery();
      }
    }),
    vscode.workspace.onDidChangeTextDocument(e => {
      if (e.contentChanges.length) for (const c of sessions()) if (c.document === e.document) c.scheduleEdit();
    }),
    vscode.workspace.onDidSaveTextDocument(doc => {
      for (const c of sessions()) if (c.document === doc) void c.refresh();
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => { for (const c of sessions()) c.retryDiscovery(); }),
    vscode.extensions.onDidChange(() => { for (const c of sessions()) c.retryDiscovery(); }),
  ];
  return vscode.Disposable.from(...subscriptions, { dispose: () => { status?.dispose(); status = undefined; } });
}
