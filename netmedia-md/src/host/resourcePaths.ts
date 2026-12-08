// Canonical, size-bounded local resource reads for export. The popup cannot authorize a new filesystem root.
import { lstat, open, type FileHandle, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, isAbsolute, relative, sep } from 'node:path';

const within = (p: string, root: string) => {
  const tail = relative(root, p);
  return tail !== '..' && !tail.startsWith('..' + sep) && !isAbsolute(tail);
};

export async function canonicalFileIn(name: string, roots: readonly string[]): Promise<string | undefined> {
  const file = await realpath(name).catch(() => undefined);
  if (!file) return;
  for (const root of roots) {
    const actual = await realpath(root).catch(() => undefined);
    if (actual && (within(name, root) || within(name, actual)) && within(file, actual)) return file;
  }
}

async function stillNamed(fd: FileHandle, file: string, roots: readonly string[]): Promise<boolean> {
  const now = await fd.stat();
  const named = await stat(file).catch(() => undefined);
  return named?.dev === now.dev && named?.ino === now.ino && await canonicalFileIn(file, roots) === file;
}

export async function readBoundedFile(name: string, roots: readonly string[], limit: number): Promise<Buffer | undefined> {
  const file = await canonicalFileIn(name, roots);
  if (!file || limit < 1) return;
  const fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await fd.stat();
    if (!before.isFile() || before.size === 0 || before.size > limit) return;
    const data = Buffer.alloc(before.size);
    let read = 0;
    while (read < data.length) {
      const { bytesRead } = await fd.read(data, read, data.length - read, read);
      if (!bytesRead) return;
      read += bytesRead;
    }
    const now = await fd.stat();
    if (now.size === before.size && await stillNamed(fd, file, roots)) return data;
  } finally {
    await fd.close();
  }
}

/** At most the first `limit` bytes of a regular file whose real path is inside the roots (never follows a link out). */
export async function readPrefix(name: string, roots: readonly string[], limit: number): Promise<Buffer | undefined> {
  const file = await canonicalFileIn(name, roots);
  if (!file || limit < 1) return;
  const fd = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!(await fd.stat()).isFile()) return;
    const data = Buffer.alloc(limit);
    const { bytesRead } = await fd.read(data, 0, limit, 0);
    return await stillNamed(fd, file, roots) ? data.subarray(0, bytesRead) : undefined;
  } finally {
    await fd.close();
  }
}

/** Check the closest existing ancestor before creating an asset directory. Dangling links fail closed. */
export async function canCreateIn(name: string, root: string): Promise<boolean> {
  if (!within(name, root)) return false;
  let path = name;
  for (;;) {
    try {
      await lstat(path);
      return !!await canonicalFileIn(path, [root]);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || path === root) return false;
      path = dirname(path);
    }
  }
}
