// The webview page: strict CSP with a per-load nonce, the bundled script, the lazy mermaid URL and the optional fonts folder.
import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';

export function html(webview: vscode.Webview, extensionUri: vscode.Uri, mode: 'edit' | 'compare' | 'diagram' = 'edit', remoteImages = false): string {
  const nonce = randomBytes(16).toString('base64url');
  const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview.js'));
  const mermaid = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'mermaid.js')); // loaded lazily by the webview with the nonce
  const fonts = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'fonts')); // non-default reading fonts, loaded only when chosen
  const boot = mode === 'diagram' ? '<div id="md-diagram-boot" role="status">Opening diagram…</div>' : '';
  const bootStyle = mode === 'diagram'
    ? '<style>#md-diagram-boot{position:fixed;inset:0;display:grid;place-items:center;color:var(--vscode-descriptionForeground);font:var(--vscode-font-size,13px) var(--vscode-font-family,system-ui)}</style>'
    : '';
  return `<!doctype html><html lang="${vscode.env.language}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:${remoteImages ? ' https:' : ''}; style-src ${webview.cspSource} 'unsafe-inline'; font-src ${webview.cspSource} data:; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1">${bootStyle}</head>
<body>${boot}<div id="editor" data-mode="${mode}" data-mermaid="${mermaid}" data-fonts="${fonts}"></div><script nonce="${nonce}" src="${script}"></script></body></html>`;
}
