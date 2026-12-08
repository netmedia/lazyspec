// Local Markdown files and project instructions for the development wishlist.
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, opendir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { WISH_STATUSES, WISH_TITLE_LIMIT, type WishSummary, type WishlistSnapshot } from '../protocol';

const PREFIX_BYTES = 16 * 1024;
const POINTER = `# netmedia.md wishlist

The originating project is \`~/macos/md\`. Read its agent instructions before working on a wish.

Review wishes with \`status: open\` or \`status: approved\`. Select items within the scope of this round. Leave deferred wishes as they are.

Keep the original \`created\` timestamp and record decisions in the wish file. Use \`approved\` for work selected but still pending, \`completed\` after recording the change and verification, and \`rejected\` or \`discarded\` with a reason. To reopen a wish, set its status to \`open\`.
`;

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

async function presentDirectory(path: string): Promise<boolean> {
  try {
    if (!(await lstat(path)).isDirectory()) throw new Error('A wishlist directory is not a real directory.');
    return true;
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return false;
    throw error;
  }
}

async function ensureDirectory(path: string): Promise<void> {
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (!hasCode(error, 'EEXIST') || !await presentDirectory(path)) throw error;
  }
}

export function cleanWishTitle(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim();
}

function parseWish(id: string, prefix: string): WishSummary | undefined {
  const frontmatter = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[\t ]*\r?\n/.exec(prefix);
  if (!frontmatter) return;
  const field = (name: string) => {
    const match = new RegExp(`^${name}:[\\t ]*([^\\r\\n]*)`, 'm').exec(frontmatter[1]);
    return match?.[1].trim().replace(/^(['"])(.*?)\1$/, '$2');
  };
  const value = field('status');
  const status = WISH_STATUSES.find((candidate) => candidate === value);
  const created = field('created');
  const timestamp = created && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(created) ? Date.parse(created) : NaN;
  const heading = /^\s*#[\t ]+([^\r\n]+)(?:\r?\n|$)/.exec(prefix.slice(frontmatter[0].length));
  const title = heading && cleanWishTitle(heading[1]);
  if (!status || !Number.isFinite(timestamp) || !title || title.length > WISH_TITLE_LIMIT) return;
  return { id, title, created: new Date(timestamp).toISOString(), status };
}

async function readWish(path: string, id: string): Promise<WishSummary | undefined> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) return;
    const { buffer, bytesRead } = await file.read(Buffer.alloc(PREFIX_BYTES), 0, PREFIX_BYTES, 0);
    return parseWish(id, buffer.toString('utf8', 0, bytesRead));
  } finally {
    await file.close();
  }
}

const wishFile = (name: string) => !name.startsWith('.') && /\.md$/i.test(name) && !/^(?:agents|claude)\.md$/i.test(name);

export class WishlistFiles {
  readonly project: string;

  constructor(private readonly root: string) {
    this.project = join(root, 'md');
  }

  async exists(): Promise<boolean> {
    return await presentDirectory(this.root) && await presentDirectory(this.project);
  }

  async watchLocation(): Promise<{ path: string; child?: string }> {
    if (!await presentDirectory(this.root)) return { path: dirname(this.root), child: basename(this.root) };
    if (!await presentDirectory(this.project)) return { path: this.root, child: 'md' };
    return { path: this.project };
  }

  async list(signal: AbortSignal): Promise<WishlistSnapshot | undefined> {
    if (!await this.exists()) return { items: [], folderExists: false };
    const items: WishSummary[] = [];
    let skipped = 0;
    for await (const entry of await opendir(this.project)) {
      if (signal.aborted) return;
      if (!wishFile(entry.name) || entry.isDirectory()) continue;
      try {
        const wish = entry.isFile() && await readWish(join(this.project, entry.name), entry.name);
        if (wish) items.push(wish);
        else skipped++;
      } catch (error) {
        if (!hasCode(error, 'ENOENT')) skipped++;
      }
    }
    items.sort((a, b) => b.created.localeCompare(a.created) || b.id.localeCompare(a.id));
    const notice = skipped === 1 ? 'One wish file could not be read.' : `${skipped} wish files could not be read.`;
    return { items, folderExists: true, ...(skipped ? { notice } : {}) };
  }

  async add(title: string): Promise<void> {
    title = cleanWishTitle(title);
    if (!title || title.length > WISH_TITLE_LIMIT) throw new Error('Invalid wish title.');
    await ensureDirectory(this.root);
    await ensureDirectory(this.project);
    for (const name of ['CLAUDE.md', 'AGENTS.md']) {
      try {
        await writeFile(join(this.project, name), POINTER, { flag: 'wx', mode: 0o600 });
      } catch (error) {
        if (!hasCode(error, 'EEXIST')) throw error;
      }
    }
    const created = new Date().toISOString();
    const slug = title.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 38).replace(/^-|-$/g, '') || 'wish';
    const base = join(this.project, `${created.slice(0, 10)}-${slug}`);
    const markdown = `---\ncreated: ${created}\nstatus: open\n---\n\n# ${title}\n`;
    try {
      await writeFile(`${base}.md`, markdown, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error;
      await writeFile(`${base}-${randomUUID()}.md`, markdown, { flag: 'wx', mode: 0o600 });
    }
  }

  async resolve(id: string): Promise<string | undefined> {
    if (/[\\/\0]/.test(id) || !wishFile(id) || !await this.exists()) return;
    const path = join(this.project, id);
    if ((await lstat(path)).isFile()) return path;
  }
}
