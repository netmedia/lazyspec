// Moving, renaming and adding the parts of a plan: a story (its requirement in the change's delta spec, its task
// group in tasks.md, its justification and dev notes in design.md) between changes or in the order of its change, a
// change to another module (x-group), the names of a story, a change and a module, a new story, a new change. Files
// only (no VS Code here): the callers ask and show, this keeps every piece of a story together.

import * as fs from 'fs';
import * as path from 'path';
import { readText } from './model';
import { readLines, writeLines } from './ops';
import { parseStories } from './stories';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const OP_HEAD = /^##\s+(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements\s*$/i;

/** Lines as a file keeps them: a blank line at the end. */
function done(lines: string[]): string[] { const l = [...lines]; while (l.length && !l[l.length - 1].trim()) { l.pop(); } return [...l, '']; }
function trimBlank(block: string[]): string[] { const b = [...block]; while (b.length && !b[b.length - 1].trim()) { b.pop(); } while (b.length && !b[0].trim()) { b.shift(); } return b; }
/** Is line i inside a code block? (``` toggles.) */
function fenced(lines: string[]): boolean[] { let f = false; return lines.map(l => { if (l.trim().startsWith('```')) { f = !f; return true; } return f; }); }

// --- a story's pieces ---------------------------------------------------------------------------------------------

interface Piece { start: number; end: number }  // [start, end) in the file's lines
/** A story's requirement in a spec file: from its "### Requirement: <id> ..." to the next requirement or "## ". */
function reqPiece(lines: string[], id: string): Piece | null {
  const rx = new RegExp(`^###\\s+Requirement:\\s*${esc(id)}\\b`);
  const start = lines.findIndex(l => rx.test(l));
  if (start < 0) { return null; }
  let end = start + 1;
  while (end < lines.length && !/^###\s+Requirement:/.test(lines[end]) && !/^##\s/.test(lines[end])) { end++; }
  while (end > start + 1 && !lines[end - 1].trim()) { end--; }
  return { start, end };
}
/** The operation heading ("## ADDED Requirements") a line sits under; '' without. */
function opAbove(lines: string[], at: number): string {
  for (let i = at; i >= 0; i--) { const m = OP_HEAD.exec(lines[i]); if (m) { return `## ${m[1].toUpperCase()} Requirements`; } if (/^##\s/.test(lines[i])) { return ''; } }
  return '';
}
/** A story's task group in tasks.md: "## n. <title> (<id>)" to the next "## ". */
function taskPiece(lines: string[], id: string): Piece | null {
  const rx = new RegExp(`^##\\s.*\\(${esc(id)}\\)\\s*$`);
  const start = lines.findIndex(l => rx.test(l));
  if (start < 0) { return null; }
  let end = start + 1;
  while (end < lines.length && !/^##\s/.test(lines[end])) { end++; }
  while (end > start + 1 && !lines[end - 1].trim()) { end--; }
  return { start, end };
}
/** A "## <heading>" section of design.md: from its heading to the next "## " (not in a code block). */
function designSection(lines: string[], heading: string): Piece | null {
  const f = fenced(lines);
  const start = lines.findIndex((l, i) => !f[i] && l.trim() === `## ${heading}`);
  if (start < 0) { return null; }
  let end = start + 1;
  while (end < lines.length && (f[end] || !/^##\s/.test(lines[end]))) { end++; }
  return { start, end };
}
/** A story's "### <id> ..." block in a design.md section. */
function designPiece(lines: string[], heading: string, id: string): Piece | null {
  const sec = designSection(lines, heading);
  if (!sec) { return null; }
  const rx = new RegExp(`^###\\s+${esc(id)}\\b`);
  let start = -1;
  for (let i = sec.start + 1; i < sec.end; i++) { if (rx.test(lines[i])) { start = i; break; } }
  if (start < 0) { return null; }
  let end = start + 1;
  while (end < sec.end && !/^###\s/.test(lines[end])) { end++; }
  while (end > start + 1 && !lines[end - 1].trim()) { end--; }
  return { start, end };
}

/** Task groups and tasks numbered again in order ("## 1." ..., "1.1" ...), when the file numbers its groups. */
export function renumberTasks(lines: string[]): string[] {
  let n = 0, numbered = false;
  const out = lines.map(l => {
    const h = /^(##\s+)(\d+)(\.\s.*)$/.exec(l);
    if (h) { numbered = true; n++; return `${h[1]}${n}${h[3]}`; }
    const t = /^(\s*-\s+\[[ xX]\]\s+)(\d+)\.(\d+)(\.?\s.*)$/.exec(l);
    if (t && n) { return `${t[1]}${n}.${t[3]}${t[4]}`; }
    return l;
  });
  return numbered ? out : lines;
}

/** The pieces of one story, cut out of its change: the requirement (with its operation and spec), its task group,
 *  its two design.md blocks - nothing else is touched. */
export interface StoryPieces { cap: string; op: string; purpose: string[]; req: string[]; tasks: string[]; just: string[]; notes: string[]; title: string; tasksHead: string; designHead: string }

function specFileOf(dir: string, id: string): { file: string; cap: string } | null {
  const specs = path.join(dir, 'specs');
  let caps: string[] = [];
  try { caps = fs.readdirSync(specs).filter(d => fs.existsSync(path.join(specs, d, 'spec.md'))); } catch { /* none */ }
  for (const cap of caps) {
    const file = path.join(specs, cap, 'spec.md');
    if (reqPiece(readLines(file), id)) { return { file, cap }; }
  }
  return null;
}
export function hasStory(dir: string, id: string): boolean { return !!specFileOf(dir, id); }

/** Everything of a story out of its change (the files written without it), as pieces to put into another. */
function takeStory(dir: string, id: string): StoryPieces {
  const at = specFileOf(dir, id);
  if (!at) { throw new Error(`The story ${id} is not in ${path.basename(dir)}.`); }
  const spec = readLines(at.file);
  const rp = reqPiece(spec, id)!;
  const op = opAbove(spec, rp.start) || '## ADDED Requirements';
  const purposeAt = spec.findIndex(l => /^##\s+Purpose\s*$/.test(l));
  const purpose = purposeAt >= 0 ? trimBlank(spec.slice(purposeAt, spec.findIndex((l, i) => i > purposeAt && /^##\s/.test(l)) < 0 ? spec.length : spec.findIndex((l, i) => i > purposeAt && /^##\s/.test(l)))) : [];
  const req = trimBlank(spec.slice(rp.start, rp.end));
  const title = (/^###\s+Requirement:\s*(?:[A-Z][A-Z0-9]{1,5}-[A-Z]-\d{2,}\s+)?(.*)$/.exec(req[0]) || [])[1] || '';
  spec.splice(rp.start, rp.end - rp.start);
  // The section without a requirement any more goes; a spec file without any, with its folder.
  const sec = spec.findIndex(l => l.trim() === op);
  if (sec >= 0) {
    let e = sec + 1;
    while (e < spec.length && !/^##\s/.test(spec[e])) { e++; }
    if (!spec.slice(sec + 1, e).some(l => /^###\s+Requirement:/.test(l))) { spec.splice(sec, e - sec); }
  }
  if (spec.some(l => /^###\s+Requirement:/.test(l))) { writeLines(at.file, done(spec)); }
  else {
    fs.rmSync(path.dirname(at.file), { recursive: true, force: true });
    const specs = path.join(dir, 'specs');
    try { if (!fs.readdirSync(specs).length) { fs.rmdirSync(specs); } } catch { /* there is something else */ }
  }

  const piece = (file: string, find: (l: string[]) => Piece | null) => {
    if (!fs.existsSync(file)) { return { lines: [] as string[], head: '' }; }
    const ls = readLines(file); const p = find(ls);
    const head = ls.find(l => /^#\s/.test(l)) || '';
    if (!p) { return { lines: [] as string[], head }; }
    const got = trimBlank(ls.slice(p.start, p.end));
    ls.splice(p.start, p.end - p.start);
    return { lines: got, head, rest: ls };
  };
  const tf = path.join(dir, 'tasks.md'), df = path.join(dir, 'design.md');
  const t = piece(tf, ls => taskPiece(ls, id));
  if ((t as { rest?: string[] }).rest) { writeLines(tf, done(renumberTasks((t as { rest: string[] }).rest))); }
  const j = piece(df, ls => designPiece(ls, 'Justification', id));
  if ((j as { rest?: string[] }).rest) { writeLines(df, done((j as { rest: string[] }).rest)); }
  const n = piece(df, ls => designPiece(ls, 'Stories', id));
  if ((n as { rest?: string[] }).rest) { writeLines(df, done((n as { rest: string[] }).rest)); }
  return { cap: at.cap, op, purpose, req, tasks: t.lines, just: j.lines, notes: n.lines, title, tasksHead: t.head, designHead: j.head || n.head };
}

/** Pieces of a story put into a change: appended to its spec of that capability (made when there is none), its
 *  tasks.md (numbered on), its design.md sections (Justification before Stories). */
function putStory(dir: string, p: StoryPieces) {
  fs.mkdirSync(path.join(dir, 'specs', p.cap), { recursive: true });
  const file = path.join(dir, 'specs', p.cap, 'spec.md');
  if (!fs.existsSync(file)) { fs.writeFileSync(file, '', 'utf8'); }
  const spec = readLines(file).filter((l, i, a) => !(i === a.length - 1 && l === ''));
  const sec = spec.findIndex(l => l.trim() === p.op);
  if (sec < 0) {
    if (!spec.length && p.purpose.length) { spec.push(...p.purpose, ''); }
    if (spec.length && spec[spec.length - 1].trim()) { spec.push(''); }
    spec.push(p.op, '', ...p.req);
  } else {
    let e = sec + 1;
    while (e < spec.length && !/^##\s/.test(spec[e])) { e++; }
    while (e > sec + 1 && !spec[e - 1].trim()) { e--; }
    spec.splice(e, 0, '', ...p.req);
  }
  writeLines(file, done(spec));

  if (p.tasks.length) {
    const tf = path.join(dir, 'tasks.md');
    let ls = fs.existsSync(tf) ? readLines(tf) : [p.tasksHead || '# Tasks', ''];
    ls = ls.filter((l, i, a) => !(i === a.length - 1 && l === ''));
    ls.push('', ...p.tasks);
    writeLines(tf, done(renumberTasks(ls)));
  }
  const df = path.join(dir, 'design.md');
  if (p.just.length || p.notes.length) {
    let ls = fs.existsSync(df) ? readLines(df) : [p.designHead || '# Design', ''];
    ls = ls.filter((l, i, a) => !(i === a.length - 1 && l === ''));
    const add = (heading: string, block: string[], before?: string) => {
      if (!block.length) { return; }
      const s = designSection(ls, heading);
      if (s) {
        let e = s.end;
        while (e > s.start + 1 && !ls[e - 1].trim()) { e--; }
        ls.splice(e, 0, '', ...block);
        return;
      }
      const b = before ? designSection(ls, before) : null;
      if (b) { ls.splice(b.start, 0, `## ${heading}`, '', ...block, ''); return; }
      if (ls.length && ls[ls.length - 1].trim()) { ls.push(''); }
      ls.push(`## ${heading}`, '', ...block);
    };
    add('Justification', p.just, 'Stories');
    add('Stories', p.notes);
    writeLines(df, done(ls));
  }
}

/** The stories of a change that are in another change already (the same id): a move would make two. */
export function moveStory(fromDir: string, toDir: string, id: string) {
  if (path.resolve(fromDir) === path.resolve(toDir)) { return; }
  if (hasStory(toDir, id)) { throw new Error(`${path.basename(toDir)} has the story ${id} already.`); }
  putStory(toDir, takeStory(fromDir, id));
}

/** A story's task group before another's (or last): the order of the stories of a change (tasks.md's). */
export function reorderStory(dir: string, id: string, beforeId: string | null) {
  const tf = path.join(dir, 'tasks.md');
  const ls = readLines(tf);
  const p = taskPiece(ls, id);
  if (!p || id === beforeId) { return; }
  const block = ls.slice(p.start, p.end);
  ls.splice(p.start, p.end - p.start);
  const at = beforeId ? taskPiece(ls, beforeId) : null;
  if (at) { ls.splice(at.start, 0, ...block, ''); }
  else { while (ls.length && !ls[ls.length - 1].trim()) { ls.pop(); } ls.push('', ...block); }
  writeLines(tf, done(renumberTasks(ls)));
}

/** A story's title everywhere it is: the requirement, its task group, its two design.md blocks (its id stays). */
export function renameStory(dir: string, id: string, title: string) {
  const t = title.replace(/\s+/g, ' ').trim();
  if (!t) { throw new Error('A story needs a title.'); }
  const at = specFileOf(dir, id);
  if (!at) { throw new Error(`The story ${id} is not in ${path.basename(dir)}.`); }
  const spec = readLines(at.file);
  const rp = reqPiece(spec, id)!;
  spec[rp.start] = `### Requirement: ${id} ${t}`;
  writeLines(at.file, done(spec));
  const tf = path.join(dir, 'tasks.md');
  if (fs.existsSync(tf)) {
    const ls = readLines(tf); const p = taskPiece(ls, id);
    if (p) { ls[p.start] = ls[p.start].replace(/^(##\s+(?:\d+\.\s+)?).*(\(.*\)\s*)$/, `$1${t} $2`).replace(/\s+$/, ''); writeLines(tf, done(ls)); }
  }
  const df = path.join(dir, 'design.md');
  if (fs.existsSync(df)) {
    const ls = readLines(df);
    for (const h of ['Justification', 'Stories']) { const p = designPiece(ls, h, id); if (p) { ls[p.start] = `### ${id} ${t}`; } }
    writeLines(df, done(ls));
  }
}

// --- a new story --------------------------------------------------------------------------------------------------

/** The next numbers of an id key in the whole of openspec/ (REZ-R-15 → R 16): requirements, scenarios, tasks. */
export function nextNumbers(osDir: string, key: string): { R: number; S: number; T: number } {
  const max = { R: 0, S: 0, T: 0 };
  const rx = new RegExp(`\\b${esc(key)}-([RST])-(\\d+)\\b`, 'g');
  const walk = (d: string) => {
    let es: fs.Dirent[] = [];
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'exports') { walk(f); } }
      else if (/\.(md|ya?ml)$/i.test(e.name)) { let m: RegExpExecArray | null; const t = readText(f); rx.lastIndex = 0; while ((m = rx.exec(t))) { const k = m[1] as 'R' | 'S' | 'T'; max[k] = Math.max(max[k], parseInt(m[2], 10)); } }
    }
  };
  walk(osDir);
  return { R: max.R + 1, S: max.S + 1, T: max.T + 1 };
}
/** The key of a change's story ids ("AGE" of AGE-R-01); '' when it has no story with an id. */
export function storyKeyOf(dir: string): string {
  const specs = path.join(dir, 'specs');
  let caps: string[] = [];
  try { caps = fs.readdirSync(specs); } catch { return ''; }
  for (const c of caps) { const s = parseStories(path.join(specs, c, 'spec.md')).find(x => x.id); if (s) { return s.id.split('-')[0]; } }
  return '';
}

export interface NewStory { cap: string; title: string; key: string; priority: string; paragraph: string; hr: boolean }
const pad = (n: number) => String(n).padStart(2, '0');
/** A new story in a change - its requirement with one scenario, its task group with one task, its justification
 *  (Made up: until it is filled in) and dev notes - where the story rules want them. Returns its id and where to
 *  open it. */
export function addStory(dir: string, osDir: string, s: NewStory): { id: string; file: string; line: number } {
  const title = s.title.replace(/\s+/g, ' ').trim();
  if (!title) { throw new Error('A story needs a title.'); }
  const n = nextNumbers(osDir, s.key);
  const id = `${s.key}-R-${pad(n.R)}`, sid = `${s.key}-S-${pad(n.S)}`, tid = `${s.key}-T-${pad(n.T)}`;
  const para = s.paragraph.replace(/\s+/g, ' ').trim() || (s.hr ? 'Tko, što i zašto - u jednoj do dvije rečenice.' : 'Who, what and why - one or two sentences.');
  const req = [
    `### Requirement: ${id} ${title}`, `**Story**: ${para}`, '', `**Priority**: ${s.priority}`, '',
    s.hr ? 'Sustav MORA (MUST) ispuniti kriterije prihvaćanja ovog zahtjeva.' : 'The system MUST meet the acceptance criteria of this story.', '',
    `#### Scenario: ${sid} ${title}`,
    s.hr ? '- **WHEN** korisnik ...' : '- **WHEN** the user ...', s.hr ? '- **THEN** aplikacija ...' : '- **THEN** the app ...',
  ];
  const tasks = ['## 1. ' + title + ` (${id})`, `- [ ] 1.1 ${tid} ${s.hr ? 'Napraviti' : 'Build'}: ${title} (${sid})`];
  const just = [`### ${id} ${title}`, `- **Made up:** ${s.hr ? 'dodano u LazySpecu - upisati odakle dolazi' : 'added in LazySpec - fill in where it comes from'}`, '- **Functional not included:** none'];
  const notes = [`### ${id} ${title}`, '- **Complexity vs. effort:** ... · effort: small', '- **Technical work:** ...', '- **Technical not included:** none'];
  putStory(dir, { cap: s.cap, op: '## ADDED Requirements', purpose: [], req, tasks, just, notes, title, tasksHead: s.hr ? '# Zadaci' : '# Tasks', designHead: s.hr ? '# Dizajn' : '# Design' });
  const file = path.join(dir, 'specs', s.cap, 'spec.md');
  const line = readLines(file).findIndex(l => l.startsWith(`### Requirement: ${id}`)) + 1;
  return { id, file, line };
}

// --- changes and modules ------------------------------------------------------------------------------------------

/** A new change's folder: .openspec.yaml (schema, date, module) and a brief with its title. */
export function createChange(osDir: string, name: string, schema: string, group: string, title: string, hr = false): string {
  const dir = path.join(osDir, 'changes', name);
  if (fs.existsSync(dir)) { throw new Error(`openspec/changes/${name} is there already.`); }
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date();
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  fs.writeFileSync(path.join(dir, '.openspec.yaml'), `schema: ${schema}\ncreated: ${date}\n${group ? `x-group: ${group}\n` : ''}`, 'utf8');
  fs.writeFileSync(path.join(dir, 'brief.md'), `# ${hr ? 'Sažetak' : 'Brief'}: ${title}\n`, 'utf8');
  return dir;
}

/** A change's module: x-group in its .openspec.yaml replaced, added, or taken away ('' = none). */
export function setGroupOf(dir: string, group: string) {
  const meta = path.join(dir, '.openspec.yaml');
  const t = readText(meta).replace(/\r/g, '');
  const ls = t.split('\n').filter((l, i, a) => !(i === a.length - 1 && l === ''));
  const at = ls.findIndex(l => /^x-group:/.test(l));
  if (group) { if (at >= 0) { ls[at] = `x-group: ${group}`; } else { ls.push(`x-group: ${group}`); } }
  else if (at >= 0) { ls.splice(at, 1); }
  fs.writeFileSync(meta, ls.join('\n') + '\n', 'utf8');
}

/** The folder's name for a title: lowercase words with hyphens, the number or date prefix of the old name kept. */
export function renamedFolder(oldName: string, slugOfTitle: string): string {
  const keep = /^((?:\d{4}-\d{2}-\d{2}-)?(?:g\d+-)?(?:\d+-)?)/.exec(oldName)?.[1] || '';
  return `${keep}${slugOfTitle}`;
}
/** A change's title, in its main document's first heading ("# Brief: Title"; its "Brief:" kept). */
export function setChangeTitle(mainFile: string, title: string, prefixes: string[]) {
  if (!fs.existsSync(mainFile)) { return; }
  const ls = readLines(mainFile);
  const i = ls.findIndex(l => /^#\s+\S/.test(l));
  const rx = new RegExp(`^(#\\s+)((?:${['Change', 'Proposal', ...prefixes].map(esc).join('|')})\\s*:\\s*)?(.*)$`);
  if (i >= 0) { const m = rx.exec(ls[i])!; ls[i] = `${m[1]}${m[2] || ''}${title}`; } else { ls.unshift(`# ${title}`, ''); }
  writeLines(mainFile, done(ls));
}
/** Files of the changes (not the archive) that name one of these folders, other than in exceptDir's own. */
export function mentionsOf(osDir: string, names: string | string[], exceptDir = ''): string[] {
  const out: string[] = [];
  const rx = mentionRx(Array.isArray(names) ? names : [names], '');   // not global: test() would keep its place between files
  const walk = (d: string) => {
    let es: fs.Dirent[] = [];
    try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if ((!exceptDir || path.resolve(f) !== path.resolve(exceptDir)) && e.name !== 'exports' && e.name !== 'archive') { walk(f); } }
      else if (/\.md$/i.test(e.name) && rx.test(readText(f))) { out.push(f); }
    }
  };
  walk(path.join(osDir, 'changes'));
  return out;
}
/** A folder's name as a word of its own (not inside a longer name), any of several (the longest first). */
const mentionRx = (names: string[], flags = 'g') => new RegExp(`(?<![A-Za-z0-9_-])(?:${[...names].sort((x, y) => y.length - x.length).map(esc).join('|')})(?![A-Za-z0-9_-])`, flags);
/** Names replaced in the files, all at once (a swap does not chain). */
export function replaceMentions(files: string[], from: string | Record<string, string>, to?: string) {
  const map = typeof from === 'string' ? { [from]: to as string } : from;
  const rx = mentionRx(Object.keys(map));
  for (const f of files) { fs.writeFileSync(f, readText(f).replace(rx, m => map[m] ?? m), 'utf8'); }
}
/** Changes renamed in the saved wholes (lazyspec: bundles: in config.yaml: their changes: lists), all at once. */
function renameInBundles(osDir: string, map: Record<string, string>) {
  const cfg = path.join(osDir, 'config.yaml');
  if (!fs.existsSync(cfg) || !Object.keys(map).length) { return; }
  const rx = mentionRx(Object.keys(map));
  const raw = fs.readFileSync(cfg, 'utf8');
  const out = raw.split(/(\r?\n)/).map(l => (/^\s+changes:\s/.test(l) ? l.replace(rx, m => map[m] ?? m) : l)).join('');
  if (out !== raw) { fs.writeFileSync(cfg, out, 'utf8'); }
}
/** A change renamed: its folder, and its name in the saved wholes. */
export function renameChangeFolder(osDir: string, from: string, to: string) {
  renameChangeFolders(osDir, [{ from, to }]);
}
/** Several folders renamed at once (in two steps, so that a swap works), the saved wholes with them. */
export function renameChangeFolders(osDir: string, renames: { from: string; to: string }[]) {
  const dir = (n: string) => path.join(osDir, 'changes', n);
  const going = new Set(renames.map(r => r.from));
  const seen = new Set<string>();
  for (const r of renames) {
    if (seen.has(r.to) || (fs.existsSync(dir(r.to)) && !going.has(r.to))) { throw new Error(`openspec/changes/${r.to} is there already.`); }
    seen.add(r.to);
  }
  renames.forEach((r, i) => fs.renameSync(dir(r.from), dir(`${r.from}.moving-${i}`)));
  renames.forEach((r, i) => fs.renameSync(dir(`${r.from}.moving-${i}`), dir(r.to)));
  renameInBundles(osDir, Object.fromEntries(renames.map(r => [r.from, r.to])));
}

// --- the order of changes and modules -----------------------------------------------------------------------------

/** The new folder names that put changes in this order: their number prefix (after a date or g<id>-) counted
 *  again, 01, 02 ...; only the ones whose name changes. Changes are listed by name, so the number is the order. */
export function renumberChanges(names: string[]): { from: string; to: string }[] {
  const w = Math.max(2, String(names.length).length);
  const out = names.map((from, i) => {
    const m = /^((?:\d{4}-\d{2}-\d{2}-)?(?:g\d+-)?)(?:\d+-)?(.*)$/.exec(from)!;
    return { from, to: `${m[1]}${String(i + 1).padStart(w, '0')}-${m[2]}` };
  });
  return out.filter(r => r.from !== r.to);
}

/** The ids of the numbered modules put in this order: the numbers in use are handed out again in order (the
 *  module first in the list gets the lowest). Returns old id → new id (only those that change). */
export function groupIdMap(order: string[]): Record<string, string> {
  if (order.some(x => !/^\d+$/.test(x))) { throw new Error('Only modules with a number as their id (1, 2, 3 ...) can be put in order.'); }
  const slots = [...order].sort((a, b) => Number(a) - Number(b));
  const map: Record<string, string> = {};
  order.forEach((id, i) => { if (id !== slots[i]) { map[id] = slots[i]; } });
  return map;
}
/** Module ids renamed all over: config.yaml (the ids, requires:, the saved wholes' groups:), keys.yaml's group:, and
 *  every change's x-group (also one that had its module from its title or folder name: x-group wins). */
export function renumberGroups(osDir: string, changes: { dir: string; group: string }[], map: Record<string, string>) {
  if (!Object.keys(map).length) { return; }
  const to = (t: string) => map[t] ?? t;
  const lines = (file: string, f: (l: string, i: number, all: string[]) => string) => {
    if (!fs.existsSync(file)) { return; }
    const raw = fs.readFileSync(file, 'utf8');
    const out = raw.split(/(\r?\n)/).map((l, i, all) => (i % 2 ? l : f(l, i, all))).join('');
    if (out !== raw) { fs.writeFileSync(file, out, 'utf8'); }
  };
  const list = (v: string) => { const m = /^(\s*\[?)(.*?)(\]?\s*)$/.exec(v)!; return m[1] + m[2].split(',').map(x => { const t = x.trim(); const q = /^(["'])(.*)\1$/.exec(t); return q ? q[1] + to(q[2]) + q[1] : to(t); }).join(', ') + m[3]; };
  let top = '', inReq = false;
  lines(path.join(osDir, 'config.yaml'), l => {
    if (l.trim() && !l.trimStart().startsWith('#') && !/^\s/.test(l) && !l.startsWith('-')) { top = /^(groups|lazyspec):/.exec(l)?.[1] || ''; inReq = false; return l; }
    if (top === 'groups') {
      let m = /^(\s*-\s+id:\s*)(["']?)([^"'\s#]+)\2(.*)$/.exec(l);
      if (m) { inReq = false; return `${m[1]}${m[2]}${to(m[3])}${m[2]}${m[4]}`; }
      m = /^(\s*(?:-\s+)?requires:\s*)(.*?)(\s*(?:#.*)?)$/.exec(l);
      if (m) { inReq = !m[2]; return m[2] ? m[1] + list(m[2]) + m[3] : l; }
      m = /^(\s*-\s+)(.+?)(\s*)$/.exec(l);
      if (inReq && m && !/^id:/.test(m[2])) { return m[1] + list(m[2]) + m[3]; }
      if (/^\s*[\w-]+:/.test(l)) { inReq = false; }
    }
    if (top === 'lazyspec') { const m = /^(\s+groups:\s*)(.+?)(\s*)$/.exec(l); if (m) { return m[1] + list(m[2]) + m[3]; } }
    return l;
  });
  lines(path.join(osDir, 'keys.yaml'), l => l.replace(/(\bgroup:\s*)(["']?)([^,"'}\s]+)\2/, (_m, a: string, q: string, v: string) => `${a}${q}${to(v)}${q}`));
  for (const c of changes) { if (map[c.group]) { setGroupOf(c.dir, map[c.group]); } }
}

// --- deleting -----------------------------------------------------------------------------------------------------

/** A story out of its change: its requirement, task group and design.md blocks, nothing left of it. */
export function deleteStory(dir: string, id: string) { takeStory(dir, id); }

/** What a story is made of, for asking before it goes: its criteria, its tasks (and the done ones). */
export function storyWeight(dir: string, id: string): { criteria: number; tasks: number; done: number } {
  const at = specFileOf(dir, id);
  const st = at ? parseStories(at.file).find(s => s.id === id) : undefined;
  const tf = path.join(dir, 'tasks.md');
  const ls = fs.existsSync(tf) ? readLines(tf) : [];
  const p = taskPiece(ls, id);
  const ts = p ? ls.slice(p.start, p.end).filter(l => /^\s*-\s+\[[ xX]\]/.test(l)) : [];
  return { criteria: st?.criteria.length || 0, tasks: ts.length, done: ts.filter(l => /\[[xX]\]/.test(l)).length };
}
/** Files in a folder, all levels (to say how much a deletion takes). */
export function filesIn(dir: string): number {
  let n = 0;
  const walk = (d: string) => { let es: fs.Dirent[] = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { if (e.isDirectory()) { walk(path.join(d, e.name)); } else { n++; } } };
  walk(dir);
  return n;
}

/** A change deleted: its folder, and its name out of the saved wholes (lazyspec: bundles:'s changes: lists). */
export function deleteChangeFolder(osDir: string, name: string) {
  const dir = path.join(osDir, 'changes', name);
  if (!fs.existsSync(dir)) { throw new Error(`openspec/changes/${name} is not there.`); }
  fs.rmSync(dir, { recursive: true, force: true });
  const cfg = path.join(osDir, 'config.yaml');
  if (!fs.existsSync(cfg)) { return; }
  const raw = fs.readFileSync(cfg, 'utf8');
  const out = raw.split(/(\r?\n)/).map(l => {
    const m = /^(\s+changes:\s*)(.*?)(\s*)$/.exec(l);
    return m ? m[1] + m[2].split(',').map(x => x.trim()).filter(x => x && x !== name).join(', ') + m[3] : l;
  }).join('');
  if (out !== raw) { fs.writeFileSync(cfg, out, 'utf8'); }
}

/** A module taken out of config.yaml (its entry in groups:, its id in the others' requires: and the saved wholes'
 *  groups:), keys.yaml's group: emptied, and the changes that named it by x-group left without one. A change that
 *  has it from its title or folder name (g<id>-) is returned: only its own name can change that. */
export function deleteGroupDef(osDir: string, id: string, changes: { dir: string; group: string; groupFrom: string }[]): string[] {
  const cfg = path.join(osDir, 'config.yaml');
  if (fs.existsSync(cfg)) {
    const raw = fs.readFileSync(cfg, 'utf8');
    const nl = raw.includes('\r\n') ? '\r\n' : '\n';
    let ls = raw.replace(/\r/g, '').split('\n');
    const g = ls.findIndex(l => /^groups:\s*(#.*)?$/.test(l));
    if (g >= 0) {
      let end = ls.length;
      for (let i = g + 1; i < ls.length; i++) { const l = ls[i]; if (l.trim() && !l.trimStart().startsWith('#') && !/^\s/.test(l) && !l.startsWith('-')) { end = i; break; } }
      const rx = new RegExp(`^(\\s*)-\\s+id:\\s*["']?${esc(id)}["']?\\s*(#.*)?$`);
      const at = ls.findIndex((l, i) => i > g && i < end && rx.test(l));
      if (at >= 0) {
        const ind = rx.exec(ls[at])![1].length;
        let e = at + 1;
        while (e < end && !(new RegExp(`^\\s{0,${ind}}-\\s`).test(ls[e]) && ls[e].length - ls[e].trimStart().length <= ind)) { e++; }
        ls.splice(at, e - at);
      }
    }
    const drop = (v: string) => { const m = /^(\s*\[?)(.*?)(\]?\s*)$/.exec(v)!; return m[1] + m[2].split(',').map(x => x.trim()).filter(x => x && x.replace(/^["']|["']$/g, '') !== id).join(', ') + m[3]; };
    let top = '', inReq = false;
    ls = ls.filter(l => {
      if (l.trim() && !l.trimStart().startsWith('#') && !/^\s/.test(l) && !l.startsWith('-')) { top = /^(groups|lazyspec):/.exec(l)?.[1] || ''; inReq = false; return true; }
      if (top === 'groups') {
        if (/^\s*(?:-\s+)?requires:\s*$/.test(l)) { inReq = true; return true; }
        if (inReq && new RegExp(`^\\s*-\\s+["']?${esc(id)}["']?\\s*$`).test(l)) { return false; }
        if (/^\s*[\w-]+:/.test(l) || /^\s*-\s+id:/.test(l)) { inReq = false; }
      }
      return true;
    });
    // requires: [..] and the wholes' groups: lists, line by line (the sections are told apart again).
    top = '';
    ls = ls.map(l => {
      if (l.trim() && !l.trimStart().startsWith('#') && !/^\s/.test(l) && !l.startsWith('-')) { top = /^(groups|lazyspec):/.exec(l)?.[1] || ''; return l; }
      if (top === 'groups') { const m = /^(\s*(?:-\s+)?requires:\s*)(\[.*\]|\S.*?)(\s*(?:#.*)?)$/.exec(l); if (m) { return m[1] + drop(m[2]) + m[3]; } }
      if (top === 'lazyspec') { const m = /^(\s+groups:\s*)(.+?)(\s*)$/.exec(l); if (m) { return m[1] + drop(m[2]) + m[3]; } }
      return l;
    });
    fs.writeFileSync(cfg, ls.join(nl), 'utf8');
  }
  const keys = path.join(osDir, 'keys.yaml');
  if (fs.existsSync(keys)) {
    const raw = fs.readFileSync(keys, 'utf8');
    const out = raw.replace(new RegExp(`(\\bgroup:\\s*)(["']?)${esc(id)}\\2(?=\\s*[,}])`, 'g'), '$1""');
    if (out !== raw) { fs.writeFileSync(keys, out, 'utf8'); }
  }
  const stuck: string[] = [];
  for (const c of changes.filter(x => x.group === id)) {
    if (c.groupFrom === 'x-group') { setGroupOf(c.dir, ''); } else { stuck.push(path.basename(c.dir)); }
  }
  return stuck;
}
