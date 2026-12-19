// Netmedia's `stories` schema (version 4): the specs are the stories - a requirement is a story (a "**Story**:"
// paragraph, "**Priority**:", the normative line), its scenarios the acceptance criteria (WHEN the user, THEN the
// app). Its tasks are tasks.md's group "## n. <title> (<REQ-ID>)"; design.md has per story its justification
// ("## Justification" → "### <REQ-ID> ...": Origin / Requested by / Made up, Functional not included) and its dev
// notes ("## Stories" → "### <REQ-ID> ...": Complexity vs. effort, Technical work, Technical not included, ...).
// This puts them together as the story page, and checks the story rules (PM Conventions SP 18). No vscode here.

import * as fs from 'fs';
import * as path from 'path';
import { slug } from './links';

export interface Criterion { id: string; name: string; given: string; when: string; then: string; and: string[]; line: number }
export interface Story {
  id: string; title: string; paragraph: string; paragraphs: string[]; priority: string; sources: string; criteria: Criterion[]; file: string; line: number;
  /** The lines (1-based) of its paragraphs and of its Priority / Sources line, in the spec. */
  paragraphLines?: number[]; priorityLine?: number;
}
export interface StoryTask { id: string; text: string; done: boolean; line: number }

const read = (f: string) => { try { return fs.readFileSync(f, 'utf8').replace(/\r/g, ''); } catch { return ''; } };
const ID = /^([A-Z][A-Z0-9]{1,5}-[A-Z]-\d{2,})\s+(.*)$/;
const sentence = (t: string) => { t = t.trim(); if (!t) { return t; } t = t[0].toUpperCase() + t.slice(1); return /[.!?…”"]$/.test(t) ? t : t + '.'; };

/** A spec's text has stories: a requirement with a "**Story**:" line. */
export function hasStories(text: string): boolean { return /^\*\*Story(?:_Purpose|_Details|_EntryPoints)?\*\*:/m.test(text); }

const STORY_LABELS = ['Story_Purpose', 'Story_Details', 'Story_EntryPoints'];

/** The stories of a spec file (requirements with a "**Story**:" line), in file order. */
export function parseStories(file: string): Story[] {
  const text = read(file); const out: Story[] = [];
  const lines = text.split('\n'); let cur: Story | null = null; let scn: Criterion | null = null;
  let parts: Record<string, string> = {}; let at: Record<string, number> = {}; let open = '';
  const done = () => {
    if (cur) {
      const keys = STORY_LABELS.some(k => parts[k]) ? STORY_LABELS.filter(k => parts[k]) : (parts.Story ? ['Story'] : []);
      cur.paragraphs = keys.map(k => parts[k]); cur.paragraph = cur.paragraphs[0] || ''; cur.paragraphLines = keys.map(k => at[k]);
    }
    parts = {}; at = {}; open = '';
  };
  lines.forEach((l, i) => {
    let m = /^###\s+Requirement:\s*(.+?)\s*$/.exec(l);
    if (m) {
      const im = ID.exec(m[1]);
      done();
      cur = { id: im ? im[1] : '', title: im ? im[2] : m[1], paragraph: '', paragraphs: [], priority: '', sources: '', criteria: [], file, line: i + 1 };
      out.push(cur); scn = null; return;
    }
    if (/^#{1,3}\s/.test(l)) { done(); cur = null; scn = null; return; }
    if (!cur) { return; }
    const c: Story = cur;
    m = /^####\s+(?:Scenario|Scenarij|Szenario):\s*(.+?)\s*$/.exec(l);
    if (m) { const im = ID.exec(m[1]); scn = { id: im ? im[1] : '', name: im ? im[2] : m[1], given: '', when: '', then: '', and: [], line: i + 1 }; c.criteria.push(scn); return; }
    if (!scn) {
      if ((m = /^\*\*(Story_Purpose|Story_Details|Story_EntryPoints|Story)\*\*:\s*(.*)$/.exec(l))) { open = m[1]; parts[m[1]] = m[2].trim(); at[m[1]] = i + 1; }
      else if (open && l.trim() && !l.startsWith('**') && !parts[open]) { parts[open] = l.trim(); at[open] = i + 1; open = ''; }  // old form: the text on the line below the label
      else if ((m = /^\*\*Priority\*\*:\s*(P\d)/.exec(l))) { c.priority = m[1]; c.priorityLine = i + 1; const s = /\*\*Sources\*\*:\s*(.*)$/.exec(l); c.sources = s ? s[1].trim() : ''; }
      return;
    }
    const sc: Criterion = scn;
    if ((m = /^- \*\*(GIVEN|WHEN|THEN|AND)\*\*\s*(.*)$/.exec(l))) {
      const k = m[1], v = m[2].trim();
      if (k === 'GIVEN') { sc.given = v; } else if (k === 'WHEN') { sc.when = v; } else if (k === 'THEN') { sc.then = v; } else { sc.and.push(v); }
    }
  });
  done();
  return out.filter(s => s.paragraph);
}

/** A criterion as one numbered line reads: "Vlasnik doda agenciju. Oba vide istu agenciju." */
export function criterionText(c: Criterion): string {
  return [c.given, c.when, c.then, ...c.and].filter(x => x).map(sentence).join(' ') || c.name;
}

/** The tasks of a story: tasks.md's group whose heading ends with "(<id>)". */
export function storyTasks(tasksText: string, id: string): StoryTask[] {
  const out: StoryTask[] = []; let on = false;
  tasksText.split('\n').forEach((l, i) => {
    if (/^##\s/.test(l)) { on = !!id && new RegExp(`\\(${id}\\)\\s*$`).test(l); return; }
    const m = on && /^- \[([ xX])\]\s+(?:\d+(?:\.\d+)+\.?\s+)?(?:([A-Z][A-Z0-9]{1,5}-T-\d{2,})\s+)?(.*)$/.exec(l);
    if (m) { out.push({ id: m[2] || '', text: m[3].trim(), done: m[1] !== ' ', line: i + 1 }); }
  });
  return out;
}
/** The line (1-based) of a story's task group heading in tasks.md, "## n. <title> (<id>)"; 0 without. */
export function storyTaskGroupLine(tasksText: string, id: string): number {
  const i = id ? tasksText.split('\n').findIndex(l => /^##\s/.test(l) && new RegExp(`\\(${id}\\)\\s*$`).test(l)) : -1;
  return i + 1;
}

/** A task's scenario references "(AGE-S-20, AGE-S-21)" as the story's criteria "(AC: 1, 2)". */
export function taskWithAc(text: string, s: Story): string {
  return text.replace(/\(((?:[A-Z][A-Z0-9]{1,5}-S-\d{2,})(?:,\s*[A-Z][A-Z0-9]{1,5}-S-\d{2,})*)\)/, (_m, ids: string) => {
    const n = ids.split(/,\s*/).map(x => s.criteria.findIndex(c => c.id === x) + 1).filter(x => x > 0);
    return n.length ? `(AC: ${n.join(', ')})` : `(${ids})`;
  });
}

/** One "## <heading>" section of design.md, without its heading line; null without it. */
function designSection(designText: string, heading: string): string | null {
  const sec = designText.split(/^## /m).slice(1).find(p => p.split('\n', 1)[0].trim() === heading);
  return sec === undefined ? null : sec.slice(sec.indexOf('\n') + 1);
}

/** A story's block in one "## <heading>" section of design.md: "### <id> ...", the bullets under it ('' without). */
export function storyBlock(designText: string, heading: string, id: string): string {
  const sec = id ? designSection(designText, heading) : null;
  if (sec === null) { return ''; }
  const m = new RegExp(`^### ${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b.*\\n?([\\s\\S]*?)(?=^### |(?![\\s\\S]))`, 'm').exec(sec);
  return m ? m[1].trim() : '';
}

/** The line (1-based) of a story's "### <id> ..." heading in one "## <heading>" section of design.md; 0 without. */
export function storyBlockLine(designText: string, heading: string, id: string): number {
  let sec = '', fence = false;
  const ls = designText.split('\n');
  for (let i = 0; i < ls.length && id; i++) {
    if (ls[i].trim().startsWith('```')) { fence = !fence; continue; }
    if (fence) { continue; }
    const h = /^## (.*)$/.exec(ls[i]);
    if (h) { sec = h[1].trim(); continue; }
    if (sec === heading && new RegExp(`^### ${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(ls[i])) { return i + 1; }
  }
  return 0;
}

/** A story's dev notes: design.md's "## Stories" → "### <id> ...". */
export function devNotes(designText: string, id: string): string { return storyBlock(designText, 'Stories', id); }

/** A story's justification: design.md's "## Justification" → "### <id> ..." (SP 18.6). */
export function justification(designText: string, id: string): string { return storyBlock(designText, 'Justification', id); }

const EFFORT = /effort:\s*\**\s*(tiny|small|medium|large)\b/i;
const MADE_UP = /^- \*\*Made up:\*\*/m;

/** A story's effort from its dev notes' "Complexity vs. effort: ... · effort: medium"; '' without. */
export function storyEffort(designText: string, id: string): string {
  const cx = /^- \*\*Complexity vs\. effort:\*\*(.*)$/m.exec(devNotes(designText, id));
  const m = cx && EFFORT.exec(cx[1]);
  return m ? m[1].toLowerCase() : '';
}

/** Does the story's justification have made-up parts (a "Made up:" bullet)? */
export function hasMadeUp(designText: string, id: string): boolean { return MADE_UP.test(justification(designText, id)); }

/** The version of the project's stories schema (openspec/schemas/stories/schema.yaml), as stories.py reads it; 3 when unknown. */
export function storiesSchemaVersion(changeDir: string): number {
  let root = path.resolve(changeDir, '..', '..');
  for (let d = path.resolve(changeDir); path.dirname(d) !== d; d = path.dirname(d)) { if (path.basename(d) === 'openspec') { root = d; break; } }
  const m = /^version:\s*(\d+)/m.exec(read(path.join(root, 'schemas', 'stories', 'schema.yaml')));
  return m ? parseInt(m[1], 10) : 3;
}

export interface ChangeFiles { dir: string; specs: string[]; tasks: string; design: string; brief: string }

/** The stories of a change, in tasks.md's order (the stories it has no group for after, in spec order). */
export function changeStories(f: ChangeFiles): Story[] {
  const all = f.specs.flatMap(parseStories);
  const tasks = read(f.tasks);
  const pos = (s: Story) => { const i = tasks.search(new RegExp(`^##\\s.*\\(${s.id}\\)\\s*$`, 'm')); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  return all.map((s, i) => ({ s, i })).sort((a, b) => pos(a.s) - pos(b.s) || a.i - b.i).map(x => x.s);
}

/** A story's heading: its ID and its title ("AGE-R-03 Upit i odluka vlasnika"); without an ID, its number. */
export function storyHeading(s: Story, n: number): string { return s.id ? `${s.id} ${s.title}` : `Story ${n} – ${s.title}`; }
/** The key of a story's page in the Read panel: in the change's folder, so its links (models.md) resolve there. */
export function storyKey(dir: string, id: string): string { return path.join(dir, `#story-${id}`); }

/** A story's page: title, meta (priority · ID · effort), the paragraphs, the criteria, its tasks, its justification
 *  (where it comes from; a made-up part marked ⚠) and its dev notes. */
export function storyPage(s: Story, n: number, f: ChangeFiles | null): string { return storyPageWithRefs(s, n, f).md; }

/** A line of a story page: the item it shows (file:at, 1-based - a requirement, scenario, task or design.md section)
 *  and the very line of the file it comes from (src), where a click opens the file. */
export interface PageRef { line: number; file: string; at: number; src: number }

/** A story's page, with the item behind each of its lines (PageRef: its line on the page, 0-based). */
export function storyPageWithRefs(s: Story, n: number, f: ChangeFiles | null): { md: string; refs: PageRef[] } {
  const L: string[] = []; const refs: PageRef[] = [];
  // Each line of the text, pointing to the item at file:at, from the file's line src (a block: src, src + 1, ...).
  const add = (text: string, file = '', at = 0, src = at) => {
    text.split('\n').forEach((l, k) => { if (file && at && l.trim()) { refs.push({ line: L.length, file, at, src: src + k }); } L.push(l); });
  };
  const req = (text: string, src = s.line) => add(text, s.file, s.line, src);
  // A design.md block's first line (after its "### <id>" heading at line h, blank lines skipped): its text's first.
  const blockStart = (design: string, h: number) => { const ls = design.split('\n'); let i = h; while (i < ls.length && !ls[i].trim()) { i++; } return i + 1; };
  const design = f ? read(f.design) : '';
  req(`**${[s.priority, s.id, storyEffort(design, s.id)].filter(x => x).join(' · ')}**`); add('');
  s.paragraphs.forEach((p, k) => { req(p, s.paragraphLines?.[k] || s.line); add(''); });
  req('### Acceptance criteria'); add('');
  s.criteria.forEach((c, i) => add(`${i + 1}. ${criterionText(c)}${c.id ? ` \`${c.id}\`` : ''}`, s.file, c.line || s.line));
  if (f) {
    const tasks = read(f.tasks);
    const ts = storyTasks(tasks, s.id);
    if (ts.length) {
      add(''); add('### Tasks', f.tasks, storyTaskGroupLine(tasks, s.id)); add('');
      for (const t of ts) { add(`- ${t.done ? '☑' : '☐'} ${t.id ? t.id + ' ' : ''}${taskWithAc(t.text, s)}`, f.tasks, t.line); }
    }
    // The spec's Sources are the story's origin: shown here, unless the justification has its own Origin.
    const j = justification(design, s.id).replace(MADE_UP, '- ⚠ **Made up:**');
    const jl = storyBlockLine(design, 'Justification', s.id);
    const src = s.sources && !/^- \*\*Origin:\*\*/m.test(j) ? `- **Sources:** ${s.sources}` : '';
    if (j || src) {
      add(''); add('### Justification', f.design, jl); add('');
      if (src) { req(src, s.priorityLine || s.line); }
      if (j) { add(j, f.design, jl, blockStart(design, jl)); }
    }
    const dn = devNotes(design, s.id);
    const dl = storyBlockLine(design, 'Stories', s.id);
    if (dn) { add(''); add('### Dev notes', f.design, dl); add(''); add(dn, f.design, dl, blockStart(design, dl)); }
  }
  add('');
  return { md: L.join('\n'), refs };
}

/** The change's main page: the stories, each linked to its page (priority, effort, ⚠ made up), then the brief. */
export function overviewPage(stories: Story[], f: ChangeFiles): string {
  const brief = read(f.brief).replace(/^# .*\n+/, ''), design = read(f.design);
  const list = stories.map((s, i) => {
    const meta = [s.priority, storyEffort(design, s.id), hasMadeUp(design, s.id) ? '⚠ made up' : ''].filter(x => x).join(' · ');
    return `${i + 1}. **[${s.title}](#${slug(storyHeading(s, i + 1))})** · ${meta} — ${s.paragraph.split(/(?<=[.!?])\s/)[0]}`;
  });
  return ['### Stories', '', ...list, '', brief.trim().replace(/^## /gm, '### ')].join('\n') + '\n';
}

/** SP 18.6 (stories schema 4), as stories.py's check_justification: "## Justification" above "## Stories", per story
 *  Origin / Requested by / Made up and Functional not included; in the dev notes Complexity vs. effort (with the
 *  effort), Technical work and Technical not included. */
function justificationIssues(design: string, stories: { id: string; head: string }[]): string[] {
  const out: string[] = [];
  const just = designSection(design, 'Justification');
  const at = (h: string) => { const m = new RegExp(`^## ${h}\\s*$`, 'm').exec(design); return m ? m.index : -1; };
  if (just === null) { out.push('design.md: no ## Justification section - per story where it comes from (SP 18.6)'); }
  else if (at('Stories') >= 0 && at('Justification') > at('Stories')) { out.push('design.md: ## Justification comes before ## Stories'); }
  const hasBlock = (heading: string, id: string) => new RegExp(`^### ${id}\\b`, 'm').test(designSection(design, heading) || '');
  for (const { id, head } of stories) {
    if (just !== null && !hasBlock('Justification', id)) { out.push(`design.md: no justification "### ${head}" under ## Justification`); }
    if (hasBlock('Justification', id)) {
      const j = justification(design, id);
      if (!/^- \*\*(Origin|Requested by|Made up):\*\*/m.test(j)) { out.push(`${head}: the justification says where the story comes from - Origin, Requested by or Made up`); }
      if (!/^- \*\*Functional not included:\*\*/m.test(j)) { out.push(`${head}: Functional not included is missing ("none" when there is none)`); }
    }
    if (!hasBlock('Stories', id)) { continue; }  // reported with the dev notes
    const d = devNotes(design, id);
    if (!storyEffort(design, id)) { out.push(`${head}: dev notes need "Complexity vs. effort: … · effort: tiny | small | medium | large"`); }
    if (!/^- \*\*Technical work:\*\*/m.test(d)) { out.push(`${head}: dev notes need Technical work (endpoints, DTOs, components, states, 360 px, errors, edge cases, reuse)`); }
    if (!/^- \*\*Technical not included:\*\*/m.test(d)) { out.push(`${head}: dev notes need Technical not included (work owned by other task IDs, or "none")`); }
  }
  return out;
}

/** The story rules (PM Conventions SP 18), as stories.py check: one entry per problem. The justification and the new
 *  dev notes (SP 18.6) only on a stories schema of version 4 or higher: on 3, stories.py only notes them. */
export function storyIssues(f: ChangeFiles): string[] {
  const out: string[] = [];
  const tasks = read(f.tasks), design = read(f.design);
  const stories: { id: string; head: string }[] = [];
  for (const file of f.specs) {
    const text = read(file);
    for (const blk of text.split(/\n(?=### Requirement:)/).slice(1)) {
      const head = blk.split('\n')[0].replace(/^### Requirement:\s*/, '');
      const body = blk.split(/\n(?=#### )/)[0].split('\n').slice(1).filter(l => l.trim() && !l.startsWith('<!--'));
      if (!body.some(l => /^\*\*Story(?:_Purpose|_Details|_EntryPoints)?\*\*:/.test(l))) { out.push(`${head}: no "**Story**:" paragraph`); continue; }
      if (body.some(l => !l.startsWith('**') && !/\bMUST\b|\bSHALL\b/.test(l))) { out.push(`${head}: text outside the story line`); }
      if (!body.some(l => /\bMUST\b|\bSHALL\b/.test(l))) { out.push(`${head}: the normative line is missing`); }
      if (!body.some(l => /^\*\*Priority\*\*: P[123]\b/.test(l))) { out.push(`${head}: "**Priority**: P1|P2|P3" is missing`); }
      if (/^- \*\*[AE]\d+ – /m.test(blk) || /^\s+\d+\.\s/m.test(blk)) { out.push(`${head}: A1/E1 paths or numbered steps - a refusal is its own criterion`); }
      const id = (ID.exec(head) || [])[1];
      if (id) { stories.push({ id, head }); }
      if (id && !new RegExp(`^##\\s.*\\(${id}\\)\\s*$`, 'm').test(tasks)) { out.push(`${head}: no task group "(${id})" in tasks.md`); }
      if (id && !devNotes(design, id)) { out.push(`${head}: no dev notes "### ${id}" under "## Stories" in design.md`); }
    }
    if (/\bpri[čc](?:a|e|i|u|om|ama)\b/i.test(text)) { out.push(`${path.basename(path.dirname(file))}: "priča" - a story is a "korisnički zahtjev"`); }
  }
  if (stories.length && storiesSchemaVersion(f.dir) >= 4) { out.push(...justificationIssues(design, stories)); }
  return out;
}
