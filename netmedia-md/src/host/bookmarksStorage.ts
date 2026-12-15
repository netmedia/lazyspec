// Persist, watch and recover per-project annotation sidecars.
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import { watch, writeFileSync, renameSync, type FSWatcher } from 'node:fs';
import * as path from 'node:path';
import { userInfo } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { isDeepStrictEqual, promisify } from 'node:util';
import { dump, load } from 'js-yaml';
import { annotationCanResolve, isBookmarkAnchor, MAX_BYTES, type BookmarkAnchor } from '../protocol';

import { suggestionBody, suggestionFromFile, suggestionTarget } from './bookmarksSuggestionFile';

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const short = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{1,64}$/.test(v);
const slug = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48).replace(/^-|-$/g, '') || 'annotation';
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);
const motivation = { bookmark: 'bookmarking', comment: 'commenting', todo: 'assessing', bug: 'assessing', question: 'questioning', draft: 'editing', check: 'assessing', note: 'describing', suggestion: 'editing' };
export const missing = (e: unknown) => object(e) && (e.code === 'ENOENT' || e.code === 'ENOTDIR');
const yaml = (value: unknown) => dump(value, { noRefs: true, lineWidth: -1 });
const git = promisify(execFile);
export async function identity(filename: string) {
  const cwd = path.dirname(filename);
  if (!vscode.workspace.isTrusted) return userInfo().username;
  try { await git('git', ['rev-parse', '--show-toplevel'], { cwd, timeout: 2000, maxBuffer: 4096 }); }
  catch { return userInfo().username; }
  const get = async (key: string) => (await git('git', ['config', '--get', key], { cwd, timeout: 2000, maxBuffer: 4096 })).stdout.trim().replace(/[\r\n]/g, ' ');
  const [name, email] = await Promise.all([get('user.name').catch(() => ''), get('user.email').catch(() => '')]);
  return name ? (email ? `${name} <${email}>` : name) : userInfo().username;
}
export const TODO_IMPORT_AUTHOR = 'Netmedia TODO import';
export type Row = { source: string; anchor?: BookmarkAnchor; filename?: string; stamp?: string; raw?: string; meta: Record<string, unknown>; dirty?: boolean };
const fields = ['offset', 'fingerprint', 'preview', 'quote', 'endQuote', 'lineHint', 'position', 'element', 'targetNode', 'detached', 'unanchored'] as const;
function readRow(raw: string, filename: string, root: string): Row {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(raw);
  if (!match) throw Error('missing YAML frontmatter');
  const meta: unknown = load(match[1], { maxAliases: 0 });
  if (!object(meta) || (meta.v !== undefined && meta.v !== 1) || typeof meta.file !== 'string' ||
      !meta.file || /[\\\0]/.test(meta.file) || /^[a-z]:\//i.test(meta.file) || path.isAbsolute(meta.file) || meta.file.split('/').includes('..')) throw Error('invalid version or source path');
  if (meta.anchor !== undefined && !object(meta.anchor)) throw Error('invalid anchor');
  const source = path.resolve(root, meta.file);
  const relative = path.relative(root, source);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) throw Error('source outside project');
  for (const field of ['created', 'updated']) {
    const value = meta[field];
    if (value !== undefined && !(typeof value === 'string' && /(Z|[+-]\d\d:\d\d)$/i.test(value) && Number.isFinite(Date.parse(value)))) throw Error('invalid timestamp');
  }
  for (const field of ['author', 'updatedBy']) if (meta[field] !== undefined && !short(meta[field], 512)) throw Error('invalid author');
  const target = meta.anchor ?? {};
  const type = meta.type ?? 'bookmark';
  if (type === 'suggestion') {
    const { suggestion, reason } = suggestionFromFile(meta, target, match[2]);
    const anchor = { id: meta.id ?? hash(path.basename(filename)), type, index: 0, offset: 0,
      fingerprint: { block: 0, before: null, after: null }, status: meta.status ?? 'open', name: meta.name,
      note: reason, preview: typeof suggestion.original === 'string' ? suggestion.original.replace(/\s+/g, ' ').slice(0, 80) : '',
      suggestion };
    if (!isBookmarkAnchor(anchor)) throw Error('invalid suggestion fields');
    return { filename, raw, meta, source, anchor };
  }
  const parts = match[2].trim().split(/^### Reply · (.+) · (\d{4}-\d\d-\d\dT[^\s]+)[ \t]*\r?$/gm);
  const replies: NonNullable<BookmarkAnchor['replies']> = [];
  for (let i = 1; i < parts.length; i += 3) replies.push({ author: parts[i], date: parts[i + 1], text: parts[i + 2].trim() });
  const anchor = { ...Object.fromEntries(fields.filter(k => target[k] !== undefined).map(k => [k, target[k]])),
    id: meta.id ?? hash(path.basename(filename)), index: target.block ?? 0, offset: target.offset ?? 0,
    fingerprint: target.fingerprint ?? { block: 0, before: null, after: null }, preview: target.preview ?? '',
    unanchored: target.unanchored ?? (!target.fingerprint || undefined), name: typeof meta.name === 'string' ? meta.name.trim() || undefined : meta.name,
    type, section: meta.section, status: annotationCanResolve(type) ? meta.status ?? 'open' : undefined,
    note: parts[0].trimEnd() || undefined, replies: replies.length ? replies : undefined };
  if (!isBookmarkAnchor(anchor)) throw Error('invalid annotation fields');
  return { filename, raw, meta, source, anchor };
}
function encode(row: Row, anchor: BookmarkAnchor, root: string, author: string) {
  const type = anchor.type ?? 'bookmark';
  const date = new Date().toISOString();
  const previous = object(row.meta.anchor) ? row.meta.anchor : {};
  const target: Record<string, unknown> = anchor.suggestion ? suggestionTarget(anchor.suggestion, previous) : { ...previous, block: anchor.index };
  if (!anchor.suggestion) for (const field of fields) {
    const value = anchor[field];
    target[field] = object(value) && object(previous[field]) ? { ...previous[field], ...value } : value;
  }
  if (!anchor.suggestion) target.preview = anchor.preview.slice(0, 80);
  const meta = { ...row.meta, v: 1, id: anchor.id, file: path.relative(root, row.source).split(path.sep).join('/'), type,
    motivation: motivation[type], name: anchor.name?.trim() || undefined, section: anchor.section, anchor: target,
    original: anchor.suggestion?.original, status: annotationCanResolve(type) || type === 'suggestion' ? anchor.status ?? 'open' : undefined, created: row.meta.created ?? date,
    author: row.meta.author ?? anchor.suggestion?.author ?? author, updated: date, updatedBy: author };
  const thread = (anchor.replies ?? []).map(r => `### Reply · ${r.author} · ${r.date}\n\n${r.text}`);
  const body = anchor.suggestion ? suggestionBody(anchor.suggestion.proposed, anchor.note) : [anchor.note, ...thread].filter(Boolean).join('\n\n');
  return { meta, raw: `---\n${yaml(meta)}---\n${body ? '\n' + body + '\n' : ''}` };
}
async function atomic(filename: string, text: string, create: boolean) {
  const tmp = path.join(path.dirname(filename), `.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, text, { flag: 'wx', mode: 0o600 });
    // A hard link publishes a new, complete file exclusively. Rename atomically replaces an existing version.
    if (create) await fs.link(tmp, filename);
    else await fs.rename(tmp, filename);
  } finally { await fs.unlink(tmp).catch(e => { if (!missing(e)) throw e; }); }
}
export class AnnotationProject {
  readonly rows = new Map<string, Row>();
  readonly dir: string;
  readonly ready: Promise<void>;
  private watcher?: FSWatcher;
  private polling?: ReturnType<typeof setTimeout>;
  private readonly recovery = new Set<string>();
  private readonly skipped = new Map<string, string>();
  private timer?: ReturnType<typeof setTimeout>;
  private scanTimer?: ReturnType<typeof setTimeout>;
  private chain = Promise.resolve();
  private closed = false;
  constructor(readonly root: string, name: string | undefined, base: string, private changed: () => void, private warn: (s: string) => void, readonly author = identity) {
    const project = path.join(base, 'projects', `${name ? slug(name) : '_no-workspace'}-${hash(root)}`);
    this.dir = path.join(project, 'annotations');
    this.ready = this.run(async () => {
      await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
      try { await fs.writeFile(path.join(project, 'project.yaml'), yaml({ name: name ?? path.basename(root), path: root }), { flag: 'wx', mode: 0o600 }); }
      catch (e) { if (!object(e) || e.code !== 'EEXIST') throw e; }
      if (!this.closed) {
        const fallback = () => {
          if (this.polling || this.closed) return;
          this.watcher?.close();
          this.warn('Native annotation watcher unavailable. Checking for external edits every second.');
          const poll = () => { if (!this.closed) this.polling = setTimeout(() => { void rescan().then(poll); }, 1000).unref(); };
          poll();
        };
        const rescan = () => this.refresh().catch(() => {});
        try {
          // A coalesced event can name a temporary file or lock instead of the affected sidecar.
          this.watcher = watch(this.dir, () => {
            clearTimeout(this.scanTimer);
            this.scanTimer = setTimeout(rescan, 100);
          });
          this.watcher.on('error', fallback);
        } catch { fallback(); }
      }
      await this.scan();
      for (const name of await fs.readdir(project)) {
        if (!/^\.pending-[a-f0-9-]+\.json$/.test(name)) continue;
        const filename = path.join(project, name);
        try {
          const entries: unknown = JSON.parse(await fs.readFile(filename, 'utf8'));
          if (!Array.isArray(entries)) throw Error('invalid recovery journal');
          for (const entry of entries) {
            if (!object(entry) || !id(entry.id) || typeof entry.file !== 'string' || path.isAbsolute(entry.file) ||
                entry.file.split(/[\\/]/).some(s => !s || s === '..') || (entry.anchor !== null && (!isBookmarkAnchor(entry.anchor) || entry.anchor.id !== entry.id))) throw Error('invalid recovery entry');
            const prior = this.rows.get(entry.id);
            if ((prior?.raw ? hash(prior.raw) : null) === entry.base) this.put(path.join(root, entry.file), entry.id, entry.anchor ?? undefined);
          }
          this.recovery.add(filename);
        } catch (e) { this.warn(String(e)); }
      }
      if (this.recovery.size) void this.flush().catch(() => {});
    });
  }
  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task);
    this.chain = next.then(() => undefined, e => this.warn(String(e)));
    return next;
  }
  private async scan() {
    const loaded = new Map<string, Row>();
    const previous = new Map<string, Row>();
    for (const row of this.rows.values()) if (row.filename && !row.dirty) previous.set(row.filename, row);
    for (const name of (await fs.readdir(this.dir)).filter(name => name.endsWith('.md'))) {
      const filename = path.join(this.dir, name);
      try {
        const stat = await fs.lstat(filename);
        if (!stat.isFile()) continue;
        if (stat.size > MAX_BYTES) throw Error('annotation file too large');
        const stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.ino}:${stat.size}`;
        const prior = previous.get(filename);
        const row = prior?.stamp === stamp && !prior.dirty ? prior : { ...readRow(await fs.readFile(filename, 'utf8'), filename, this.root), stamp };
        const key = row.anchor!.id;
        if (loaded.has(key)) throw Error('duplicate annotation ID');
        loaded.set(key, row);
        this.skipped.delete(filename);
      } catch (e) {
        const reason = e instanceof Error && e.name !== 'YAMLException' ? e.message : 'invalid YAML';
        if (!missing(e) && this.skipped.get(filename) !== reason) this.warn(`Skipping ${name}: ${reason}`);
        this.skipped.set(filename, reason);
      }
    }
    for (const [key, row] of this.rows) if (row.dirty) loaded.set(key, row);
    const changed = loaded.size !== this.rows.size || [...loaded].some(([key, row]) =>
      !this.rows.has(key) || this.rows.get(key)?.raw !== row.raw || this.rows.get(key)?.filename !== row.filename);
    this.rows.clear();
    for (const [key, row] of loaded) this.rows.set(key, row);
    if (changed) this.changed();
  }
  publish() { this.changed(); }
  refresh() { return this.run(() => this.scan()); }
  put(source: string, key: string, anchor?: BookmarkAnchor, publish = true, priorMeta: Row['meta'] = {}) {
    const row = this.rows.get(key) ?? { source, meta: priorMeta };
    if (row.source !== source || isDeepStrictEqual(row.anchor, anchor)) return;
    row.anchor = anchor;
    row.dirty = true;
    this.rows.set(key, row);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush().catch(() => {}); }, 300);
    if (publish) this.changed();
  }
  private async withLock<T>(lock: string, task: () => Promise<T>): Promise<T> {
    const deadline = Date.now() + 2500;
    for (;;) {
      try { await fs.mkdir(lock, { mode: 0o700 }); break; }
      catch (e) {
        if (!object(e) || e.code !== 'EEXIST') throw e;
        const age = await fs.stat(lock).then(s => Date.now() - s.mtimeMs, () => 0);
        if (age > 60000) { await fs.rmdir(lock).catch(() => {}); continue; }
        if (Date.now() > deadline) throw Error('Another window is writing this annotation. Refresh to retry.');
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }
    try { return await task(); }
    finally { await fs.rmdir(lock); }
  }
  private write(key: string, row: Row, by: string) {
    // All windows acquire the same per-ID lock before comparing and replacing the previous bytes.
    return this.withLock(path.join(this.dir, '.' + hash(key) + '.lock'), () => this.writeLocked(key, row, by));
  }
  private async writeLocked(key: string, row: Row, by: string) {
    const anchor = row.anchor;
    const target = anchor?.suggestion && row.filename ? row.filename : anchor ? path.join(this.dir, `${slug(anchor.name || anchor.preview || anchor.type || 'bookmark')}-${hash(key)}.md`) : undefined;
    if (row.filename) {
      const current = await fs.readFile(row.filename, 'utf8').catch(e => { if (!missing(e)) throw e; });
      if (current !== row.raw) {
        row.dirty = false;
        this.warn('An annotation changed on disk before saving. Reloading the external edit.');
        await this.scan();
        return;
      }
    }
    if (anchor && target) {
      const { raw, meta } = encode(row, anchor, this.root, by);
      if (Buffer.byteLength(raw) > MAX_BYTES) throw Error('Annotation exceeds the file size limit');
      await atomic(target, raw, target !== row.filename);
      if (row.filename && row.filename !== target) await fs.unlink(row.filename);
      Object.assign(row, { filename: target, raw, meta, stamp: undefined });
    } else if (row.filename) {
      await fs.unlink(row.filename);
      row.filename = undefined;
      row.raw = undefined;
    }
    row.dirty = row.anchor !== anchor;
    if (!row.dirty && !anchor) this.rows.delete(key);
  }
  private get importMarker() { return path.join(path.dirname(this.dir), 'imported.json'); }

  async todoImportRecorded(): Promise<boolean> {
    const marker = await this.readImportMarker();
    return Array.isArray(marker.netmediaTodo);
  }

  private async readImportMarker(): Promise<Record<string, unknown>> {
    const raw = await fs.readFile(this.importMarker, 'utf8').catch(e => { if (!missing(e)) throw e; });
    const data: unknown = raw === undefined ? {} : JSON.parse(raw);
    if (!object(data) || (data.netmediaTodo !== undefined &&
        (!Array.isArray(data.netmediaTodo) || !data.netmediaTodo.every(id)))) throw Error('Invalid imported.json');
    return data;
  }

  async importTodo(entries: readonly { source: string; anchor: BookmarkAnchor }[]) {
    await this.ready;
    return this.run(() => this.withLock(path.join(path.dirname(this.dir), '.todo-import.lock'), async () => {
      const ledger = await this.readImportMarker();
      const imported = new Set<string>(Array.isArray(ledger.netmediaTodo) ? ledger.netmediaTodo : []);
      await this.scan();
      let added = 0, known = 0;
      try {
        for (const { source, anchor } of entries) {
          if (imported.has(anchor.id) || this.rows.has(anchor.id)) {
            imported.add(anchor.id);
            known++;
            continue;
          }
          if (!isBookmarkAnchor(anchor)) throw Error('An imported annotation exceeds the supported field limits.');
          const row = { source, anchor, meta: {} };
          await this.write(anchor.id, row, TODO_IMPORT_AUTHOR);
          this.rows.set(anchor.id, row);
          imported.add(anchor.id);
          added++;
        }
        // Keep the IDs after an annotation is edited or removed. Source files remain read-only.
        await atomic(this.importMarker, JSON.stringify({ ...ledger, netmediaTodo: [...imported] }, null, 2) + '\n', false);
      } finally {
        if (added) this.changed();
      }
      return { added, known };
    }));
  }

  flush() {
    clearTimeout(this.timer);
    return this.run(async () => {
      const errors = [];
      const authors = new Map<string, string>();
      for (const [key, row] of [...this.rows]) if (row.dirty) {
        try {
          const folder = path.dirname(row.source);
          const by = row.anchor ? authors.get(folder) ?? await this.author(row.source) : '';
          if (by) authors.set(folder, by);
          await this.write(key, row, by);
        }
        catch (e) { errors.push(String(e)); }
      }
      if (errors.length) throw Error(errors.join('\n'));
      for (const filename of this.recovery) { await fs.rm(filename, { force: true }); this.recovery.delete(filename); }
    });
  }
  dispose() {
    if (this.closed) return;
    // VS Code does not await subscription disposal; leave outstanding operations recoverable before returning.
    const entries = [...this.rows].flatMap(([id, r]) => r.dirty ? [{ id, file: path.relative(this.root, r.source), base: r.raw ? hash(r.raw) : null, anchor: r.anchor ?? null }] : []);
    if (entries.length) {
      const file = path.join(path.dirname(this.dir), '.pending-' + randomUUID() + '.json');
      try {
        writeFileSync(file + '.tmp', JSON.stringify(entries), { mode: 0o600, flag: 'wx' });
        renameSync(file + '.tmp', file);
        this.recovery.add(file);
      } catch (e) { this.warn(String(e)); }
    }
    this.closed = true;
    this.watcher?.close();
    clearTimeout(this.polling);
    clearTimeout(this.scanTimer);
    void this.flush().catch(() => {});
  }
}
