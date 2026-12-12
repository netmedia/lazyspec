// PDF export writes a private print-only HTML file. The browser supplies its own pagination and PDF dialog.
import * as vscode from 'vscode';
import { lstat, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hardenExport } from '../shared/hardenExport';
import { WORD_MAX_MEDIA, WORD_MAX_PNG } from '../shared/wordExport';
import { confirmExport, exportImages } from './exportAssets';
import { rasterMedia } from './rasterMedia';
import { remoteImagesAllowed } from './trust';
import type { ExportWarnings } from '../protocol';

const PREFIX = 'netmedia-md-print-';
const MAX_HTML = 64 * 1024 * 1024;
const DAY = 86400000;
export const safeTitle = (t: string) => t.replace(/[^A-Za-z0-9 _-]+/g, '').trim().slice(0, 60).trim() || 'Document';
const unescapeAttr = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

async function inlineImages(html: string, document: vscode.TextDocument, remote: boolean) {
  const read = exportImages(document);
  const parts: string[] = [];
  let offset = 0, omittedImages = 0, reducedGraphics = 0, remaining = WORD_MAX_MEDIA;
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0];
    const local = /\sdata-md-src="([^"]*)"/i.exec(tag);
    const src = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const url = src && unescapeAttr(src[1] ?? src[2] ?? src[3]).trim();
    if (!local && (!url || remote && /^https:\/\//i.test(url))) continue;
    if (!local && url && /^data:image\//i.test(url)) {
      const header = /^data:image\/(?:png|jpeg|gif);base64,([a-z0-9+/=]{1,131072})/i.exec(url);
      const dimensions = header && rasterMedia(Buffer.from(header[1], 'base64'));
      if (dimensions && (dimensions.width > 1300 || dimensions.height > 1700)) reducedGraphics++;
      continue;
    }
    const asset = local && remaining > 0 ? await read(unescapeAttr(local[1]), Math.min(WORD_MAX_PNG, remaining)) : undefined;
    const clean = tag.replace(/\sdata-md-src="[^"]*"/i, '').replace(/\ssrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    let replacement = clean;
    if (asset) {
      remaining -= asset.data.length;
      const dimensions = rasterMedia(asset.data);
      if (dimensions && (dimensions.width > 1300 || dimensions.height > 1700)) reducedGraphics++;
      replacement = clean.replace(/<img\b/i, `<img src="data:${asset.mime};base64,${asset.data.toString('base64')}"`);
    } else omittedImages++;
    parts.push(html.slice(offset, match.index), replacement);
    offset = match.index + tag.length;
  }
  parts.push(html.slice(offset));
  return { html: parts.join(''), omittedImages, reducedGraphics };
}

async function sweep() {
  const files = await readdir(tmpdir(), { withFileTypes: true });
  for (const entry of files.filter(e => e.isDirectory() && /^netmedia-md-print-[A-Za-z0-9]{6}$/.test(e.name)).slice(0, 100)) {
    const path = join(tmpdir(), entry.name);
    try {
      const stat = await lstat(path);
      if (!stat.isDirectory() || Date.now() - stat.mtimeMs < DAY) continue;
      if (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)) continue;
      await rm(path, { recursive: true });
    } catch { /* exports can be removed independently */ }
  }
}

export async function exportPdf(html: string, title: string, document: vscode.TextDocument, warnings: ExportWarnings = {}) {
  if (!html || html.length > MAX_HTML) return;
  const remote = remoteImagesAllowed(document.uri);
  const inline = await inlineImages(html, document, remote);
  if (!await confirmExport({
    ...warnings,
    omittedImages: inline.omittedImages,
    reducedGraphics: (warnings.reducedGraphics ?? 0) + inline.reducedGraphics,
  })) return;
  const directory = await mkdtemp(join(tmpdir(), PREFIX));
  const file = join(directory, `${safeTitle(title)}.html`);
  try {
    await writeFile(file, hardenExport(inline.html, remote), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    if (!await vscode.env.openExternal(vscode.Uri.file(file))) throw new Error('browser unavailable');
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  void sweep().catch(() => {});
  void vscode.window.showInformationMessage('Opened in your browser: choose Save as PDF in the print dialog.');
}
