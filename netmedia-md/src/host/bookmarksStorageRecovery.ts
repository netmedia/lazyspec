// Read and write the annotation project's pending-write journal.
import * as fs from 'node:fs/promises';
import { writeFileSync, renameSync } from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isBookmarkAnchor, type BookmarkAnchor } from '../protocol';
import { hash, object, type Row } from './bookmarksStorageFormat';

type RecoveryEntry = { id: string; file: string; base: string | null; anchor: BookmarkAnchor | null; exact?: true };

function isEntry(value: unknown): value is RecoveryEntry {
  return object(value) && typeof value.id === 'string' && /^[a-z0-9-]{1,64}$/.test(value.id) &&
    typeof value.file === 'string' && !path.isAbsolute(value.file) && !value.file.split(/[\\/]/).some(s => !s || s === '..') &&
    (value.base === null || typeof value.base === 'string') &&
    (value.anchor === null || (isBookmarkAnchor(value.anchor) && value.anchor.id === value.id));
}

export async function* pendingJournals(project: string) {
  for (const name of await fs.readdir(project)) {
    if (!/^\.pending-[a-f0-9-]+\.json$/.test(name)) continue;
    const filename = path.join(project, name);
    yield { filename, async read() {
      const entries: unknown = JSON.parse(await fs.readFile(filename, 'utf8'));
      if (!Array.isArray(entries) || !entries.every(isEntry)) throw Error('invalid recovery journal');
      return entries;
    } };
  }
}

export function replayAnnotationWrite(entry: RecoveryEntry, root: string, rows: ReadonlyMap<string, Row>,
    exact: Set<string>, put: (source: string, id: string, anchor?: BookmarkAnchor, meta?: Row['meta']) => void) {
  const prior = rows.get(entry.id);
  const source = prior?.source ?? path.join(root, entry.file);
  if ((prior?.raw ? hash(prior.raw) : null) === entry.base) {
    put(source, entry.id, entry.anchor ?? undefined);
    if (entry.anchor === null && entry.exact === true && prior) exact.add(entry.id);
  } else if (entry.anchor && !isDeepStrictEqual(prior?.anchor, entry.anchor)) {
    const copy = { ...entry.anchor, id: randomUUID() };
    put(source, copy.id, copy, prior?.meta);
  }
}

export function journalPending(root: string, dir: string, rows: ReadonlyMap<string, Row>, exact: ReadonlySet<string>) {
  const entries: RecoveryEntry[] = [...rows].flatMap(([id, row]) => row.dirty ? [{
    id, file: path.relative(root, row.source), base: row.raw ? hash(row.raw) : null,
    anchor: row.anchor ?? null, exact: exact.has(id) ? true : undefined,
  }] : []);
  if (!entries.length) return;
  const filename = path.join(path.dirname(dir), '.pending-' + randomUUID() + '.json');
  writeFileSync(filename + '.tmp', JSON.stringify(entries), { mode: 0o600, flag: 'wx' });
  renameSync(filename + '.tmp', filename);
  return filename;
}
