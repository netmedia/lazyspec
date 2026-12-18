// URIs the user asked to see as plain text (Show Source, toggle view, diagram Show source): the always-open rule must leave
// those tabs alone for as long as any text tab of the URI is open (alwaysOpen.ts clears the mark when the last one closes).
import * as vscode from 'vscode';
import { ExplicitMarks } from '../shared/alwaysOpen';

const marks = new ExplicitMarks();

export const markExplicitText = (uri: vscode.Uri) => marks.mark(uri.toString());
export const isExplicitText = (uri: vscode.Uri): boolean => marks.has(uri.toString());
export const textTabClosed = (uri: vscode.Uri, stillOpen: number) => marks.closed(uri.toString(), stillOpen);

export function clearExplicitTextIfClosed(uri: vscode.Uri) {
  const key = uri.toString();
  const open = vscode.window.tabGroups.all.some(group => group.tabs.some(tab =>
    tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === key));
  textTabClosed(uri, Number(open));
}
