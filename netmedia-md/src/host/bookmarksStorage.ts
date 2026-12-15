// Persist, watch and recover per-project annotation sidecars.
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import { watch, type FSWatcher } from 'node:fs';
import * as path from 'node:path';
import { userInfo } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { isDeepStrictEqual, promisify } from 'node:util';
import { isBookmarkAnchor, MAX_BYTES, type BookmarkAnchor } from '../protocol';

import { encode, hash, object, readRow, slug, yaml, type Row, type SavedAnnotation } from './bookmarksStorageFormat';
export type { Row } from './bookmarksStorageFormat';
import { publishAnnotationMove } from './bookmarksStorageMove';
import { atomic, missing, projectFolder, removeFile, restoreAnnotationRows, retry, saveAnchor, withLock } from './bookmarksStorageIO';
export { missing } from './bookmarksStorageIO';
import { mergeAnnotation } from './bookmarksStorageMerge';
import { journalPending, pendingJournals, replayAnnotationWrite } from './bookmarksStorageRecovery';
import { inside, pathKey } from './workspace';
import { pathKey as fileKey } from '../shared/imageRefs';

const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{1,64}$/.test(v);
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
export class AnnotationProject {
  readonly rows = new Map<string, Row>();
  readonly dir: string;
  readonly ready: Promise<void>;
  private watcher?: FSWatcher;
  private polling?: ReturnType<typeof setTimeout>;
  private readonly recovery = new Set<string>();
  private readonly skipped = new Map<string, string>();
  private readonly movedFrom = new Map<string, Map<string, BookmarkAnchor>>();
  private readonly exactRemovals = new Set<string>();
  private timer?: ReturnType<typeof setTimeout>;
  private scanTimer?: ReturnType<typeof setTimeout>;
  private chain = Promise.resolve();
  private closed = false;
  constructor(readonly root: string, name: string | undefined, base: string, private changed: () => void, private warn: (s: string) => void,
      readonly author = identity, private peers: () => Iterable<AnnotationProject> = () => []) {
    const project = projectFolder(base, root, name ? slug(name) : '_no-workspace');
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
      for await (const journal of pendingJournals(project)) {
        try {
          for (const entry of await journal.read()) replayAnnotationWrite(entry, root, this.rows, this.exactRemovals,
            (source, key, anchor, meta) => this.put(source, key, anchor, true, meta));
          this.recovery.add(journal.filename);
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
  private async diskRows() {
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
    return loaded;
  }
  private rememberMove(key: string, previous: Row, source: string) {
    if (!previous.anchor || fileKey(previous.source) === fileKey(source)) return;
    const history = this.movedFrom.get(key) ?? new Map<string, BookmarkAnchor>();
    history.set(fileKey(previous.source), previous.anchor);
    this.movedFrom.set(key, history);
  }
  private forget(key: string) {
    this.rows.delete(key);
    this.movedFrom.delete(key);
    this.exactRemovals.delete(key);
  }
  private async scan() {
    const loaded = await this.diskRows();
    for (const [key, row] of this.rows) {
      if (row.dirty) loaded.set(key, row);
      else if (loaded.has(key)) this.rememberMove(key, row, loaded.get(key)!.source);
      else this.movedFrom.delete(key);
    }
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
    if (fileKey(row.source) !== fileKey(source)) {
      const base = this.movedFrom.get(key)?.get(fileKey(source));
      if (!base || !anchor || !row.anchor) return;
      const merged = mergeAnnotation(base, anchor, row.anchor);
      if (!merged) {
        const copy = { ...anchor, id: randomUUID() };
        this.put(row.source, copy.id, copy, publish, row.meta);
        return;
      }
      anchor = merged;
    }
    if (isDeepStrictEqual(row.anchor, anchor)) return;
    this.exactRemovals.delete(key);
    row.anchor = anchor;
    row.dirty = true;
    this.rows.set(key, row);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush().catch(() => {}); }, 300);
    if (publish) this.changed();
  }
  removeExact(saved: SavedAnnotation) {
    const key = saved.anchor.id;
    const row = this.rows.get(key);
    if (!row || row.dirty || row.anchor !== saved.anchor || row.raw !== saved.raw || row.filename !== saved.filename) return;
    this.put(row.source, key, undefined, false);
    this.exactRemovals.add(key);
    // The writer clears the filename only after this tombstone removes its sidecar.
    return () => {
      if (row.filename === undefined) return true;
      if (this.rows.get(key) === row && this.exactRemovals.delete(key)) this.rows.set(key, saved);
      return false;
    };
  }

  restoreRemoved(rows: readonly SavedAnnotation[], onError: (reason: unknown) => void) {
    return this.run(async () => {
      await this.scan();
      if (await restoreAnnotationRows(this.dir, this.rows, rows, async key => (await this.diskRows()).has(key), onError)) this.changed();
    });
  }
  private async write(key: string, row: Row, by: string) {
    // All windows acquire the same per-ID lock before comparing and replacing the previous bytes.
    const lock = '.' + hash(key) + '.lock';
    const base = await withLock(path.join(this.dir, lock), () => this.writeLocked(key, row, by));
    if (!base) return;
    // Cross-project moves use both locks. Release the old one before looking in the
    // other open projects, then verify the destination again under its own lock.
    const matches: AnnotationProject[] = [];
    for (const project of this.peers()) {
      if (project.dir === this.dir) continue;
      await project.ready;
      if ((await project.diskRows()).has(key)) matches.push(project);
    }
    const edit = row.anchor;
    const destination = matches.length === 1 && matches[0];
    if (edit && destination) {
      const saved = await withLock(path.join(destination.dir, lock), async () => {
        const disk = (await destination.diskRows()).get(key);
        if (!disk?.anchor || !base.meta.created || disk.meta.created !== base.meta.created || disk.meta.author !== base.meta.author) return false;
        const anchor = mergeAnnotation(base.anchor!, edit, disk.anchor);
        if (anchor) await saveAnchor(destination.dir, destination.root, { ...disk }, anchor, by);
        else await destination.saveCopy(disk, edit, by);
        return true;
      });
      if (saved) {
        void destination.refresh().catch(() => {});
        if (row.anchor === edit) this.forget(key);
        this.changed();
        return;
      }
    }
    if (edit) await this.saveCopy(row, edit, by);
    if (row.anchor === edit) this.forget(key);
    this.changed();
  }
  private async saveCopy(row: Row, edit: BookmarkAnchor, by: string) {
    const anchor = { ...edit, id: randomUUID() };
    const saved: Row = { source: row.source, meta: row.meta, anchor };
    await saveAnchor(this.dir, this.root, saved, anchor, by);
    this.rows.set(anchor.id, saved);
    this.warn('An annotation changed on disk. The pending edit was saved as a separate annotation.');
  }
  moveRow(id: string, from: string, destination: AnnotationProject, source: string,
      expected: BookmarkAnchor, replacement = expected, valid?: () => Promise<boolean>) {
    return id !== expected.id ? Promise.resolve(false) : this.moveRows(from, destination, source, [{ expected, replacement }], valid);
  }

  /** Reserve the whole group under the same per-ID locks that ordinary saves use. */
  async moveRows(from: string, destination: AnnotationProject, source: string,
      moves: readonly { expected: BookmarkAnchor; replacement: BookmarkAnchor }[],
      valid: () => Promise<boolean> = async () => true): Promise<boolean> {
    const root = vscode.Uri.file(destination.root), target = vscode.Uri.file(source);
    if (!moves.length || !inside(target, root) || pathKey(target) === pathKey(root)) return false;
    // Keep the project root's spelling in relative sidecar paths on case-insensitive volumes.
    const tail = target.path.split('/').filter(Boolean).slice(root.path.split('/').filter(Boolean).length);
    source = vscode.Uri.joinPath(root, ...tail).fsPath;
    const relative = path.relative(destination.root, source).split(path.sep).join('/');
    if (/[\\\0]/.test(relative) || /^[a-z]:\//i.test(relative) || relative.split('/').includes('..')) return false;
    const cross = this !== destination;
    const stores = cross ? [this, destination].sort((a, b) => a.dir < b.dir ? -1 : 1) : [this];
    const ids = moves.map(({ expected }) => expected.id).sort();
    if (new Set(ids).size !== ids.length) return false;
    const locks = stores.flatMap(project => ids.map(id => path.join(project.dir, '.' + hash(id) + '.lock')));
    const move = async () => {
      if (cross) await destination.scan();
      const by = await destination.author(source);
      const batch: Array<{ id: string; row: Row; original: BookmarkAnchor; replacement: BookmarkAnchor;
        meta: Row['meta']; text: string; file: string; oldFile?: string; oldText?: string }> = [];
      for (const { expected, replacement } of moves) {
        const { id } = expected, row = this.rows.get(id);
        if (!row?.anchor || id !== replacement.id || fileKey(row.source) !== fileKey(from) ||
            !isDeepStrictEqual(row.anchor, expected) || (cross && destination.rows.has(id))) return false;
        const { meta, raw } = encode({ ...row, source }, replacement, destination.root, by);
        if (Buffer.byteLength(raw) > MAX_BYTES) throw Error('Annotation exceeds the file size limit');
        const name = row.filename ? path.basename(row.filename) : `${slug(replacement.name || replacement.preview || replacement.type || 'bookmark')}-${hash(id)}.md`;
        const file = path.join(destination.dir, name);
        batch.push({ id, row, original: row.anchor, replacement, meta, text: raw, file, oldFile: row.filename, oldText: row.raw });
      }
      const current = async () => await valid() && batch.every(({ id, row, original }) =>
        row.anchor === original && (!cross || !destination.rows.has(id)));
      if (!await publishAnnotationMove(batch, atomic, current)) return false;
      for (const { id, row, original, replacement, file, text, meta } of batch) {
        if (!cross) this.rememberMove(id, row, source);
        if (cross) this.forget(id);
        const dirty = row.anchor !== original;
        Object.assign(row, { source, anchor: dirty ? row.anchor : replacement, filename: file, raw: text, meta, stamp: undefined, dirty });
        destination.rows.set(id, row);
        if (dirty) void destination.flush().catch(() => {});
      }
      return true;
    };
    // Stable ordering prevents deadlocks for opposite-direction moves across windows.
    const lock = (i: number): Promise<boolean> => i === locks.length ? move() : withLock(locks[i], () => lock(i + 1));
    const run = (i: number): Promise<boolean> => i === stores.length ? lock(0) : stores[i].run(() => run(i + 1));
    const moved = await run(0);
    if (moved) this.changed();
    return moved;
  }
  private async writeLocked(key: string, row: Row, by: string) {
    let rebased = false;
    if (row.filename) {
      const current = await fs.readFile(row.filename, 'utf8').catch(e => { if (!missing(e)) throw e; });
      if (current !== row.raw) {
        const disk = (await this.diskRows()).get(key);
        if (this.exactRemovals.delete(key) && !row.anchor) {
          if (disk) this.rows.set(key, disk);
          else this.forget(key);
          this.changed();
          return;
        }
        const base = readRow(row.raw!, row.filename, this.root);
        const edit = row.anchor;
        if (!disk && edit) return base;
        const merged = edit && disk?.anchor && mergeAnnotation(base.anchor!, edit, disk.anchor);
        if (disk) this.rememberMove(key, base, disk.source);
        if (disk && (merged || (!edit && isDeepStrictEqual(disk.anchor, base.anchor)))) {
          Object.assign(row, disk, { anchor: merged, dirty: true });
          rebased = true;
        } else {
          if (edit) await this.saveCopy(disk ?? row, edit, by);
          if (row.anchor === edit) {
            if (disk) this.rows.set(key, disk);
            else this.forget(key);
          }
          this.changed();
          return;
        }
      }
    }
    const anchor = row.anchor;
    if (anchor) {
      await saveAnchor(this.dir, this.root, row, anchor, by);
    } else if (row.filename) {
      await removeFile(row.filename);
      row.filename = undefined;
      row.raw = undefined;
    }
    row.dirty = row.anchor !== anchor;
    if (!row.dirty && !anchor) this.forget(key);
    if (rebased) this.changed();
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
    return this.run(() => withLock(path.join(path.dirname(this.dir), '.todo-import.lock'), async () => {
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
      for (const filename of this.recovery) { await retry(() => fs.rm(filename, { force: true })); this.recovery.delete(filename); }
    });
  }
  dispose() {
    if (this.closed) return;
    // VS Code does not await subscription disposal; leave outstanding operations recoverable before returning.
    try {
      const file = journalPending(this.root, this.dir, this.rows, this.exactRemovals);
      if (file) this.recovery.add(file);
    } catch (e) { this.warn(String(e)); }
    this.closed = true;
    this.watcher?.close();
    clearTimeout(this.polling);
    clearTimeout(this.scanTimer);
    void this.flush().catch(() => {});
  }
}
