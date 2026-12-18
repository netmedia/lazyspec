// Publish a complete sidecar move or restore its previous files on a failed write.
import * as fs from 'node:fs/promises';
import { removeFile } from './bookmarksStorageIO';

interface MoveFile {
  oldFile?: string;
  oldText?: string;
  file: string;
  text: string;
}

type Write = (file: string, text: string, create: boolean) => Promise<void>;
type Written = { file: string; before?: string; after?: string };

async function read(file: string) {
  try { return await fs.readFile(file, 'utf8'); }
  catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return;
    throw error;
  }
}

export async function publishAnnotationMove(files: readonly MoveFile[], write: Write, valid: () => Promise<boolean>) {
  for (const { oldFile, oldText, file } of files) {
    if (oldFile && await read(oldFile) !== oldText) return false;
    if (file !== oldFile && await read(file) !== undefined) return false;
  }
  // From here the batch is committed to this destination. Later document changes
  // can update the selectors for the entire group after publication.
  if (!await valid()) return false;
  const written: Written[] = [];
  try {
    for (const { oldFile, oldText, file, text } of files) {
      if (file === oldFile && await read(file) !== oldText) throw Error('A source annotation changed during its move.');
      await write(file, text, file !== oldFile);
      written.push({ file, before: file === oldFile ? oldText : undefined, after: text });
    }
    for (const { oldFile, oldText, file } of files) {
      if (!oldFile || oldFile === file) continue;
      if (await read(oldFile) !== oldText) throw Error('A source annotation changed during its move.');
      await removeFile(oldFile);
      written.push({ file: oldFile, before: oldText });
    }
    return true;
  } catch (error) {
    for (const { file, before, after } of written.reverse()) {
      // Preserve an external editor's changes if it did not respect our per-ID locks.
      if (await read(file) !== after) throw Error('An annotation changed during rollback. The remaining copies were kept.', { cause: error });
      if (before === undefined) await removeFile(file);
      else await write(file, before, after === undefined);
    }
    throw error;
  }
}
