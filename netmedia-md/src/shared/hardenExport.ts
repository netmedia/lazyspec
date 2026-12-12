// Export hardening (host side, pure): the exported page is opened from file:// in the user's browser, so the host — not the
// webview — decides its CSP and its only script.
import { randomBytes } from 'node:crypto';

/** The page the webview built, made safe by the host: every script, CSP/refresh meta and frame/embed/base tag is removed (inline handlers are not rewritten: that cut
 *  inside quoted attribute values; the host CSP's script nonce blocks them), then the host's own CSP (first in <head>) and its one print script are added. */
export function hardenExport(html: string, remoteImages = false): string {
  const nonce = randomBytes(16).toString('base64url');
  const body = html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
    .replace(/<script\b[^>]*>/gi, '')
    .replace(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => (/http-equiv/i.test(tag) ? '' : tag))
    .replace(/<\/?(?:iframe|object|embed|base|frame|frameset|link|form)\b[^>]*>/gi, '');
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:${remoteImages ? ' https:' : ''}; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'">`;
  const print = `<script nonce="${nonce}">addEventListener('load',()=>setTimeout(print,300))</script>`;
  const rest = body.replace(/^\s*(?:<!doctype html>\s*)?(?:<html(?:\s[^>]*)?>\s*)?(?:<head\s*>\s*)?/i, '');
  const page = '<!doctype html><html><head>' + csp + rest;
  return /<\/body>/i.test(page) ? page.replace(/<\/body>/i, print + '</body>') : page + print;
}
