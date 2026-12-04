// A longer answer than an input box takes: a page in the editor with a text area, OK and Cancel (Ctrl/Cmd+Enter,
// Escape). For what a change or a group is about - a few sentences, not one line.

import * as vscode from 'vscode';
import { BASE_CSS, esc } from './ui';

export function askText(title: string, prompt: string, opts: { placeholder?: string; value?: string; ok?: string; context?: string } = {}): Promise<string | undefined> {
  return new Promise(resolve => {
    const panel = vscode.window.createWebviewPanel('lazyspec.ask', title, vscode.ViewColumn.Active, { enableScripts: true });
    let done = false;
    const finish = (v?: string) => {
      if (done) { return; }
      done = true;
      resolve(v);
      panel.dispose();
    };
    panel.onDidDispose(() => { if (!done) { done = true; resolve(undefined); } });
    panel.webview.onDidReceiveMessage((m: { ok?: boolean; text?: string }) => finish(m.ok ? String(m.text || '') : undefined));
    panel.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>${BASE_CSS}
body { background: var(--vscode-editor-background); }
.wrap { max-width: 820px; margin: 0 auto; padding: 28px 16px; }
h1 { font-size: 1.25em; font-weight: 600; margin: 0 0 6px; color: var(--nm-accent); }
.prompt { color: var(--vscode-descriptionForeground); margin: 0 0 14px; line-height: 1.5; }
.ctx { white-space: pre-wrap; max-height: 45vh; overflow: auto; margin: 0 0 14px; padding: 10px 12px; border-left: 3px solid var(--nm-accent); border-radius: 0 6px 6px 0;
  background: var(--vscode-textBlockQuote-background); line-height: 1.5; }
textarea { width: 100%; min-height: 260px; resize: vertical; padding: 10px 12px; border-radius: 6px; font-family: var(--vscode-font-family); font-size: 1.05em; line-height: 1.55;
  color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); caret-color: var(--nm-accent); }
textarea:focus { outline: none; border-color: var(--nm-accent); box-shadow: 0 0 0 1px var(--nm-accent); }
.bar { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
.bar .hint { margin-left: auto; color: var(--vscode-descriptionForeground); font-size: .9em; }
</style></head><body><div class="wrap">
<h1>${esc(title)}</h1>
${opts.context ? `<div class="ctx">${esc(opts.context)}</div>` : ''}<p class="prompt">${esc(prompt)}</p>
<textarea id="t" placeholder="${esc(opts.placeholder || '')}">${esc(opts.value || '')}</textarea>
<div class="bar"><button class="btn" id="ok">${esc(opts.ok || 'OK')}</button><button class="btn secondary" id="cancel">Cancel</button><span class="hint">Ctrl+Enter to confirm · Escape to cancel</span></div>
</div>
<script>
const vscode = acquireVsCodeApi();
const t = document.getElementById('t');
t.focus();
t.setSelectionRange(t.value.length, t.value.length);
const ok = () => vscode.postMessage({ ok: true, text: t.value });
document.getElementById('ok').addEventListener('click', ok);
document.getElementById('cancel').addEventListener('click', () => vscode.postMessage({ ok: false }));
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ok(); }
  if (e.key === 'Escape') { e.preventDefault(); vscode.postMessage({ ok: false }); }
});
</script></body></html>`;
  });
}
