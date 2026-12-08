// Copy a link to a heading: `<workspace-relative path>#slug` on the clipboard.
import * as vscode from 'vscode';

const VALID = /^[\p{L}\p{N}_-]+$/u;

export async function copyHeadingLink(slug: string, document: vscode.TextDocument): Promise<void> {
  if (!slug || slug.length > 200 || !VALID.test(slug)) return;
  await vscode.env.clipboard.writeText(`${vscode.workspace.asRelativePath(document.uri, false)}#${slug}`);
}
