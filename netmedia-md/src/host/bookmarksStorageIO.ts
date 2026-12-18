// Publish annotation files atomically and serialize cooperating windows with per-ID locks.
import * as fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MAX_BYTES, type BookmarkAnchor } from '../protocol';
import { encode, hash, object, sidecarName, type Row, type SavedAnnotation } from './bookmarksStorageFormat';

export const missing = (e: unknown) => object(e) && (e.code === 'ENOENT' || e.code === 'ENOTDIR');
const windows = process.platform === 'win32';
// Windows refuses to rename or delete a file for a moment while antivirus, the indexer or a sync client holds it.
const busy = (e: unknown) => windows && object(e) && (e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'EBUSY');
export async function retry<T>(task: () => Promise<T>, transient = busy): Promise<T> {
  for (let delay = 10; ; delay *= 2) {
    try { return await task(); }
    catch (e) { if (delay > 640 || !transient(e)) throw e; }
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}
export const removeFile = (filename: string) => retry(() => fs.unlink(filename));

/** The project's storage folder. Windows paths ignore case, so its name must too; a folder keyed by the exact spelling is kept. */
export function projectFolder(base: string, root: string, label: string, platform = process.platform, exists: (folder: string) => boolean = existsSync) {
  const folder = (key: string) => path.join(base, 'projects', `${label}-${hash(key)}`);
  if (platform !== 'win32') return folder(root);
  const current = folder(root.normalize('NFC').toLowerCase());
  const legacy = folder(root);
  return exists(current) || !exists(legacy) ? current : legacy;
}

export async function atomic(filename: string, text: string, create: boolean) {
  const tmp = path.join(path.dirname(filename), `.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(tmp, text, { flag: 'wx', mode: 0o600 });
    // A hard link publishes a new, complete file exclusively. Rename atomically replaces an existing version.
    if (create) await retry(() => fs.link(tmp, filename)).catch(async (e: unknown) => {
      // Volumes without hard links (FAT, exFAT, some network shares): an exclusive copy still never overwrites.
      if (!object(e) || !['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS'].includes(String(e.code))) throw e;
      await fs.copyFile(tmp, filename, fs.constants.COPYFILE_EXCL);
    });
    else await retry(() => fs.rename(tmp, filename));
  } finally { await retry(() => fs.unlink(tmp)).catch(e => { if (!missing(e)) throw e; }); }
}
export async function withLock<T>(lock: string, task: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 2500;
  for (;;) {
    try { await fs.mkdir(lock, { mode: 0o700 }); break; }
    catch (e) {
      // On Windows a lock another window is still deleting reports EPERM or EACCES instead of EEXIST.
      if (!object(e) || (e.code !== 'EEXIST' && !busy(e))) throw e;
      const age = await fs.stat(lock).then(s => Date.now() - s.mtimeMs, () => 0);
      if (age > 60000) { await fs.rmdir(lock).catch(() => {}); continue; }
      if (Date.now() > deadline) throw Error('Another window is writing this annotation. Refresh to retry.');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  try { return await task(); }
  finally { await retry(() => fs.rmdir(lock)); }
}

export async function saveAnchor(dir: string, root: string, row: Row, anchor: BookmarkAnchor, by: string) {
  const target = path.join(dir, sidecarName(row, anchor));
  const { raw, meta } = encode(row, anchor, root, by);
  if (Buffer.byteLength(raw) > MAX_BYTES) throw Error('Annotation exceeds the file size limit');
  await atomic(target, raw, target !== row.filename);
  if (row.filename && row.filename !== target) await removeFile(row.filename);
  Object.assign(row, { filename: target, raw, meta, stamp: undefined });
}

export async function restoreAnnotationRows(dir: string, rows: Map<string, Row>, saved: readonly SavedAnnotation[],
    onDisk: (id: string) => Promise<boolean>, onError: (reason: unknown) => void) {
  let restored = false;
  for (const original of saved) {
    const key = original.anchor.id;
    try {
      await withLock(path.join(dir, '.' + hash(key) + '.lock'), async () => {
        if (await onDisk(key) || rows.has(key)) return;
        await atomic(original.filename, original.raw, true);
        const pending = rows.get(key);
        rows.set(key, pending ? { ...original, anchor: pending.anchor, dirty: true } : { ...original, dirty: false });
        restored = true;
      });
    } catch (reason) { onError(reason); }
  }
  return restored;
}
