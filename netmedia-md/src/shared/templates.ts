// Pure (no vscode) template helpers shared by the host listing and the webview picker: which `.templates` folders to
// look in, a template's title/description from its file, and placeholder filling on insert.

/** `.templates` folders for a document: its folder and each parent up to (and including) the workspace root that
 *  contains it, then every other workspace root. Nearest first, no duplicates. Paths are POSIX URI paths. */
export function templateDirs(docDir: string, roots: string[]): string[] {
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
  const rs = roots.map(norm);
  const inside = (d: string, r: string) => d === r || d.startsWith(r === '/' ? '/' : r + '/');
  const root = rs.filter((r) => inside(norm(docDir), r)).sort((a, b) => b.length - a.length)[0];
  const out: string[] = [];
  const add = (d: string) => { const t = `${d === '/' ? '' : d}/.templates`; if (!out.includes(t)) out.push(t); };
  let d = norm(docDir);
  for (;;) {
    add(d);
    if (!root || d === root) break;
    const up = d.slice(0, d.lastIndexOf('/')) || '/';
    if (up === d) break;
    d = up;
  }
  rs.forEach(add);
  return out;
}

const FRONT = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Frontmatter value of a top-level `key:` (quotes removed), '' when absent. */
function fmValue(front: string, key: string): string {
  const m = new RegExp(`^${key}:[ \\t]*(.*)$`, 'mi').exec(front);
  return m ? m[1].trim().replace(/^(["'])(.*)\1$/, '$2') : '';
}

/** `product-spec.md` → `Product spec`. */
export const prettifyName = (file: string) => {
  const s = file.replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : file;
};

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Title (frontmatter `title:` or the prettified file name) and description (frontmatter `description:` or the first
 *  line of text, ≤ 100 chars) of a template file. */
export function templateMeta(text: string, fileName: string): { title: string; description: string } {
  const m = FRONT.exec(text);
  const front = m?.[1] ?? '';
  const body = m ? text.slice(m[0].length) : text;
  const first = body.split(/\r?\n/).map((l) => l.replace(/^\s*(?:#{1,6}\s+|[-*+>]\s+(?:\[[ xX]\]\s+)?)*/, '').trim()).find((l) => l && !l.startsWith('<!--'));
  return { title: fmValue(front, 'title') || prettifyName(fileName), description: clip(fmValue(front, 'description') || first || '', 100) };
}

/** Template markdown → text to insert: frontmatter dropped, `{{date}}` → today (YYYY-MM-DD), `{{title}}` → the page title. */
export function fillTemplate(md: string, vars: { date: string; title: string }): string {
  return md.replace(FRONT, '').replace(/\{\{\s*date\s*\}\}/gi, () => vars.date).replace(/\{\{\s*title\s*\}\}/gi, () => vars.title);
}

/** Local date as YYYY-MM-DD. */
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
