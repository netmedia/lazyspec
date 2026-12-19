// The stories schema: story pages in reading order and by title; links between them stay in the Read panel.
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { artifactFiles, fileTitle } from '../src/model';

function change(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-stories-'));
  fs.mkdirSync(path.join(dir, 'stories'));
  fs.writeFileSync(path.join(dir, 'stories.md'), '# Partnerske agencije\n\n## Stories\n');
  for (const [n, t] of [[1, 'Agencije'], [2, 'Kalendar'], [10, 'Obavijesti']] as const) {
    fs.writeFileSync(path.join(dir, 'stories', `${n}-x.md`), `[← All stories](../stories.md#stories)\n\n# Story ${n} – ${t}\n`);
  }
  return dir;
}

test('stories: the overview first, then the pages by number', () => {
  const dir = change();
  const files = artifactFiles(dir, '{stories.md,stories/*.md}').map(f => path.relative(dir, f).replace(/\\/g, '/'));
  assert.deepStrictEqual(files, ['stories.md', 'stories/1-x.md', 'stories/2-x.md', 'stories/10-x.md']);
});

test('stories: a page is named by its title', () => {
  const dir = change();
  assert.strictEqual(fileTitle(path.join(dir, 'stories', '2-x.md')), 'Story 2 – Kalendar');
  assert.strictEqual(fileTitle(path.join(dir, 'nothing.md')), '');
});

test('links: an anchor on the page, another part of the panel, a folder, a document outside, the web', () => {
  const { linkTarget, slug } = require('../src/links');
  const dir = change();
  const ov = path.join(dir, 'stories.md'), s2 = path.join(dir, 'stories', '2-x.md'), spec = path.join(dir, 'specs', 'a', 'spec.md');
  const tabs = [{ title: 'Specs', parts: [{ file: spec, heading: 'a' }] }, { title: 'Stories', parts: [{ file: ov, heading: '' }, { file: s2, heading: '' }] }];
  assert.deepStrictEqual(linkTarget(tabs, s2, '#acceptance-criteria'), { kind: 'part', tab: 1, file: s2, anchor: 'acceptance-criteria' });
  assert.deepStrictEqual(linkTarget(tabs, s2, '../stories.md#stories'), { kind: 'part', tab: 1, file: ov, anchor: 'stories' });
  assert.deepStrictEqual(linkTarget(tabs, s2, '../specs/a/spec.md#scenario-age-s-01-vi%C5%A1e'), { kind: 'part', tab: 0, file: spec, anchor: 'scenario-age-s-01-više' });
  assert.deepStrictEqual(linkTarget(tabs, ov, 'specs/'), { kind: 'part', tab: 0, file: spec, anchor: '' });
  assert.deepStrictEqual(linkTarget(tabs, ov, 'brief.md'), { kind: 'open', file: path.join(dir, 'brief.md') });
  assert.deepStrictEqual(linkTarget(tabs, ov, 'https://x.hr/a'), { kind: 'external', url: 'https://x.hr/a' });
  assert.strictEqual(slug('Scenario: AGE-S-01 Više korisnika'), 'scenario-age-s-01-više-korisnika');
  assert.strictEqual(slug('Story 4 – Upit i odluka'), 'story-4--upit-i-odluka');
});

test('the stories schema: a requirement is a story - its page from the spec, tasks.md and design.md', () => {
  const st = require('../src/stories');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-v3-'));
  fs.mkdirSync(path.join(dir, 'specs', 'agency-access'), { recursive: true });
  const spec = path.join(dir, 'specs', 'agency-access', 'spec.md');
  fs.writeFileSync(spec, '## Purpose\nAgencies.\n\n## ADDED Requirements\n\n### Requirement: AGE-R-03 Upit i odluka vlasnika\n**Story**: Agencija šalje upit. Vlasnik odluči.\n\n**Priority**: P1 · **Sources**: D5\n\nSustav MORA (MUST) ispuniti kriterije prihvaćanja ovog zahtjeva.\n\n#### Scenario: AGE-S-20 Upit za slobodan dan\n- **WHEN** korisnik agencije pošalje upit\n- **THEN** upit čeka vlasnika\n\n#### Scenario: AGE-S-24 Dan zauzet\n- **GIVEN** dan je u međuvremenu zauzet\n- **WHEN** vlasnik odobri upit\n- **THEN** aplikacija odbije odobrenje (409)\n\n### Requirement: AGE-R-01 Agencije\n**Story**: Vlasnik vodi agencije. Svaka ima korisnike.\n\n**Priority**: P1\n\nSustav MORA (MUST) ispuniti kriterije prihvaćanja ovog zahtjeva.\n\n#### Scenario: AGE-S-01 Dva korisnika\n- **WHEN** vlasnik doda agenciju\n- **THEN** agencija je na popisu\n');
  fs.writeFileSync(path.join(dir, 'tasks.md'), '# Zadaci\n\n## 1. Zajedničko\n- [ ] 1.1 AGE-T-10 Ugovor\n\n## 2. Agencije (AGE-R-01)\n- [ ] 2.1 AGE-T-20 Popis (AGE-S-01)\n\n## 3. Upit i odluka vlasnika (AGE-R-03)\n- [x] 3.1 AGE-T-31 `POST /api/agency/bookings` (AGE-S-20)\n- [ ] 3.2 AGE-T-35 Zauzetost u transakciji (AGE-S-24) (iz AGE-T-06)\n');
  fs.writeFileSync(path.join(dir, 'design.md'), '# Dizajn\n\n## Ugovori\nx\n\n## Stories\n\n### AGE-R-01 Agencije\n- **Data:** `Agency`\n\n### AGE-R-03 Upit i odluka vlasnika\n- **Routes:**\n  - `POST /api/bookings/{id}/approve` — Vlasnik\n');
  fs.writeFileSync(path.join(dir, 'brief.md'), '# Partnerske agencije\n\n## Problem\nPoruke.\n');
  const f = { dir, specs: [spec], tasks: path.join(dir, 'tasks.md'), design: path.join(dir, 'design.md'), brief: path.join(dir, 'brief.md') };
  const stories = st.changeStories(f);
  assert.deepStrictEqual(stories.map((s: { id: string }) => s.id), ['AGE-R-01', 'AGE-R-03']);  // tasks.md's order
  const page = st.storyPage(stories[1], 2, f);
  assert.ok(page.startsWith('**P1 · AGE-R-03**'));
  assert.ok(page.includes('- **Sources:** D5'));
  assert.ok(page.includes('Agencija šalje upit. Vlasnik odluči.'));
  assert.ok(!page.includes('MUST'));
  assert.ok(page.includes('1. Korisnik agencije pošalje upit. Upit čeka vlasnika. `AGE-S-20`'));
  assert.ok(page.includes('2. Dan je u međuvremenu zauzet. Vlasnik odobri upit. Aplikacija odbije odobrenje (409). `AGE-S-24`'));
  assert.ok(page.includes('- ☑ AGE-T-31 `POST /api/agency/bookings` (AC: 1)'));
  assert.ok(page.includes('- ☐ AGE-T-35 Zauzetost u transakciji (AC: 2) (iz AGE-T-06)'));
  // No ## Justification (schema 3): the spec's Sources are the story's origin, under Justification, not Dev notes.
  assert.ok(page.includes('### Justification\n\n- **Sources:** D5\n\n### Dev notes\n\n- **Routes:**\n  - `POST /api/bookings/{id}/approve` — Vlasnik'), page);
  const ov = st.overviewPage(stories, f);
  assert.ok(ov.includes('2. **[Upit i odluka vlasnika](#age-r-03-upit-i-odluka-vlasnika)** · P1 — Agencija šalje upit.'), ov);
  assert.strictEqual(st.storyHeading(stories[1], 2), 'AGE-R-03 Upit i odluka vlasnika');  // the ID says which one: no "Story 2 –"
  assert.strictEqual(st.storyHeading({ ...stories[1], id: '' }, 2), 'Story 2 – Upit i odluka vlasnika');
  assert.ok(ov.includes('### Problem'));
  assert.deepStrictEqual(st.storyIssues(f), []);
  fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8').replace('**Story**: Agencija', 'Ova priča: Agencija').replace('- **THEN** upit čeka vlasnika', '- **THEN** upit čeka vlasnika\n- **E1 – x**: y → z'));
  const issues = st.storyIssues(f).join('\n');
  assert.ok(issues.includes('AGE-R-03 Upit i odluka vlasnika: no "**Story**:" paragraph'), issues);
  assert.ok(issues.includes('priča'), issues);
});

// The stories schema version 4 (SP 18.6): design.md's ## Justification and the new dev notes. test/fixtures/stories,
// copied, so a test can change it.
function storiesV4(): { root: string; f: { dir: string; specs: string[]; tasks: string; design: string; brief: string } } {
  const src = path.resolve(__dirname, '..', '..', 'test', 'fixtures', 'stories');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-v4-'));
  fs.cpSync(src, root, { recursive: true });
  const dir = path.join(root, 'openspec', 'changes', 'agency-booking');
  return { root, f: { dir, specs: [path.join(dir, 'specs', 'agency-access', 'spec.md')], tasks: path.join(dir, 'tasks.md'), design: path.join(dir, 'design.md'), brief: path.join(dir, 'brief.md') } };
}

test('stories v4: one reader for a story block of any design.md section; devNotes still reads ## Stories', () => {
  const st = require('../src/stories');
  const { f } = storiesV4(); const design = fs.readFileSync(f.design, 'utf8');
  assert.strictEqual(st.justification(design, 'AGE-R-01'), '- **Requested by:** vlasnik Ivo, na sastanku 3.12., "agencije trebaju svoje korisnike"\n- **Functional not included:** none');
  assert.ok(st.justification(design, 'AGE-R-03').startsWith('- **Origin:**\n  - D5 "vlasnik odobrava svaki upit"'));
  assert.ok(st.justification(design, 'AGE-R-03').endsWith('- **Functional not included:** otkazivanje upita (AGE-R-05)'));  // stops at ## Stories
  assert.ok(st.devNotes(design, 'AGE-R-01').startsWith('- **Complexity vs. effort:** popis i obrazac · effort: small'));
  assert.ok(st.devNotes(design, 'AGE-R-03').endsWith('— Vlasnik'));  // the last block runs to the end
  assert.strictEqual(st.storyBlock(design, 'Ugovori', 'AGE-R-01'), '');
  assert.strictEqual(st.justification(design, 'AGE-R-99'), '');
  assert.strictEqual(st.justification('# x\n\n## Stories\n\n### AGE-R-01 A\n- y\n', 'AGE-R-01'), '');
  assert.strictEqual(st.storyEffort(design, 'AGE-R-03'), 'medium');
  assert.strictEqual(st.storyEffort(design, 'AGE-R-99'), '');
  assert.ok(st.hasMadeUp(design, 'AGE-R-03') && !st.hasMadeUp(design, 'AGE-R-01'));
});

test('stories v4: the page - effort in the header, Justification between Tasks and Dev notes, ⚠ on Made up', () => {
  const st = require('../src/stories');
  const { f } = storiesV4();
  const [a, b] = st.changeStories(f);
  const page = st.storyPage(b, 2, f);
  assert.ok(page.startsWith('**P2 · AGE-R-03 · medium**'), page);
  const at = (h: string) => page.indexOf(h);
  assert.ok(at('### Acceptance criteria') < at('### Tasks') && at('### Tasks') < at('### Justification') && at('### Justification') < at('### Dev notes'), page);
  assert.ok(page.includes('- ⚠ **Made up:** rok od 24 sata za odluku - bez roka upit visi zauvijek'), page);
  assert.ok(!page.includes('- **Sources:**'), page);  // its own Origin says where it comes from
  assert.ok(page.includes('### Dev notes\n\n- **Complexity vs. effort:** zauzetost u transakciji · effort: medium'), page);
  // No Origin: the spec's Sources line is the origin, at the top of Justification.
  const pa = st.storyPage(a, 1, f);
  assert.ok(pa.startsWith('**P1 · AGE-R-01 · small**'), pa);
  assert.ok(pa.includes('### Justification\n\n- **Sources:** S1 §2\n- **Requested by:** vlasnik Ivo'), pa);
  assert.ok(!pa.includes('⚠'), pa);
  const ov = st.overviewPage([a, b], f);
  assert.ok(ov.includes('1. **[Agencije](#age-r-01-agencije)** · P1 · small — Vlasnik vodi agencije.'), ov);
  assert.ok(ov.includes('2. **[Upit i odluka vlasnika](#age-r-03-upit-i-odluka-vlasnika)** · P2 · medium · ⚠ made up — Agencija šalje upit.'), ov);
});

test('story page: every line it shows points to the item to edit (requirement, scenario, task, design.md section)', () => {
  const st = require('../src/stories');
  const { f } = storiesV4();
  const [, b] = st.changeStories(f);
  const { md, refs } = st.storyPageWithRefs(b, 2, f);
  assert.strictEqual(md, st.storyPage(b, 2, f));
  const lines = md.split('\n');
  const at = (text: string) => { const i = lines.findIndex((l: string) => l.includes(text)); assert.ok(i >= 0, text); return refs.find((r: { line: number }) => r.line === i); };
  const lineOf = (file: string, text: string) => fs.readFileSync(file, 'utf8').split('\n').findIndex(l => l.includes(text)) + 1;
  const spec = f.specs[0];
  const req = lineOf(spec, '### Requirement: AGE-R-03');
  assert.deepStrictEqual(at('**P2 · AGE-R-03 · medium**'), { line: 0, file: spec, at: req, src: req });
  assert.deepStrictEqual(at('Agencija šalje upit.'), { line: lines.indexOf('Agencija šalje upit. Vlasnik odluči.'), file: spec, at: req, src: lineOf(spec, '**Story**: Agencija šalje upit') });
  assert.strictEqual(at('### Acceptance criteria')!.at, req);
  assert.deepStrictEqual(at('`AGE-S-20`'), { line: lines.findIndex((l: string) => l.includes('`AGE-S-20`')), file: spec, at: lineOf(spec, '#### Scenario: AGE-S-20'), src: lineOf(spec, '#### Scenario: AGE-S-20') });
  assert.deepStrictEqual(at('AGE-T-20'), { line: lines.findIndex((l: string) => l.includes('AGE-T-20')), file: f.tasks, at: lineOf(f.tasks, 'AGE-T-20'), src: lineOf(f.tasks, 'AGE-T-20') });
  assert.strictEqual(at('### Tasks')!.at, lineOf(f.tasks, '## 2. Upit i odluka vlasnika (AGE-R-03)'));
  // Justification and Dev notes: their heading and every line of the block - design.md's "### AGE-R-03" of that section.
  const design = fs.readFileSync(f.design, 'utf8').split('\n');
  const jl = design.indexOf('## Justification'), sl = design.indexOf('## Stories');
  const jBlock = design.findIndex((l, i) => i > jl && l.startsWith('### AGE-R-03')) + 1, dBlock = design.findIndex((l, i) => i > sl && l.startsWith('### AGE-R-03')) + 1;
  for (const t of ['### Justification', '- **Origin:**', 'S1 §4.2', '⚠ **Made up:**', 'otkazivanje upita (AGE-R-05)']) { assert.deepStrictEqual([t, at(t)!.file, at(t)!.at], [t, f.design, jBlock]); }
  for (const t of ['### Dev notes', 'zauzetost u transakciji', '409 kad je dan zauzet', '— Vlasnik']) { assert.deepStrictEqual([t, at(t)!.file, at(t)!.at], [t, f.design, dBlock]); }
  // A click opens design.md at the very line: each line of a block is its own line there.
  for (const t of ['- **Origin:**', 'S1 §4.2', '**Made up:**', 'otkazivanje upita (AGE-R-05)', 'zauzetost u transakciji', '409 kad je dan zauzet', '— Vlasnik']) {
    assert.strictEqual(at(t)!.src, lineOf(f.design, t), t);
  }
  assert.strictEqual(at('### Justification')!.src, jBlock);
  assert.ok(refs.every((r: { line: number }) => lines[r.line].trim()), 'no blank line points anywhere');
  // No Origin (AGE-R-01): its Sources line is the spec's, so it edits the requirement.
  const [a] = st.changeStories(f);
  const pa = st.storyPageWithRefs(a, 1, f), la = pa.md.split('\n');
  const srcLine = la.findIndex((l: string) => l.startsWith('- **Sources:**'));
  assert.deepStrictEqual(pa.refs.find((r: { line: number }) => r.line === srcLine), { line: srcLine, file: spec, at: lineOf(spec, '### Requirement: AGE-R-01'), src: lineOf(spec, '**Priority**: P1 · **Sources**: S1 §2') });
  assert.strictEqual(st.storyBlockLine(fs.readFileSync(f.design, 'utf8'), 'Ugovori', 'AGE-R-01'), 0);
});

test('stories v4: the justification rules on schema 4, none of them on schema 3', () => {
  const st = require('../src/stories');
  const { root, f } = storiesV4();
  assert.strictEqual(st.storiesSchemaVersion(f.dir), 4);
  assert.deepStrictEqual(st.storyIssues(f), []);
  const design = fs.readFileSync(f.design, 'utf8');
  // Each rule broken once.
  fs.writeFileSync(f.design, design
    .replace('- **Requested by:** vlasnik Ivo, na sastanku 3.12., "agencije trebaju svoje korisnike"\n', '')
    .replace('- **Functional not included:** otkazivanje upita (AGE-R-05)\n', '')
    .replace('popis i obrazac · effort: small', 'popis i obrazac')
    .replace('- **Technical work:** `GET /api/agencies`, prazan popis, 360 px\n', '')
    .replace('- **Technical not included:** none\n', ''));
  const issues = st.storyIssues(f);
  assert.deepStrictEqual(issues, [
    'AGE-R-01 Agencije: the justification says where the story comes from - Origin, Requested by or Made up',
    'AGE-R-01 Agencije: dev notes need "Complexity vs. effort: … · effort: tiny | small | medium | large"',
    'AGE-R-01 Agencije: dev notes need Technical work (endpoints, DTOs, components, states, 360 px, errors, edge cases, reuse)',
    'AGE-R-03 Upit i odluka vlasnika: Functional not included is missing ("none" when there is none)',
    'AGE-R-03 Upit i odluka vlasnika: dev notes need Technical not included (work owned by other task IDs, or "none")',
  ]);
  // A story without its block; then the section after ## Stories; then no section at all.
  fs.writeFileSync(f.design, design.replace(/### AGE-R-01 Agencije\n- \*\*Requested by[\s\S]*?\n\n/, ''));
  assert.deepStrictEqual(st.storyIssues(f), ['design.md: no justification "### AGE-R-01 Agencije" under ## Justification']);
  const [head, rest] = design.split('## Justification\n'); const [just, dev] = rest.split('## Stories\n');
  fs.writeFileSync(f.design, head + '## Stories\n' + dev + '\n## Justification\n' + just);
  assert.deepStrictEqual(st.storyIssues(f), ['design.md: ## Justification comes before ## Stories']);
  fs.writeFileSync(f.design, head + '## Stories\n' + dev);
  assert.deepStrictEqual(st.storyIssues(f), ['design.md: no ## Justification section - per story where it comes from (SP 18.6)']);
  // Schema 3 (or no stories schema in the project): none of these.
  const schema = path.join(root, 'openspec', 'schemas', 'stories', 'schema.yaml');
  fs.writeFileSync(schema, fs.readFileSync(schema, 'utf8').replace('version: 4', 'version: 3'));
  assert.strictEqual(st.storiesSchemaVersion(f.dir), 3);
  assert.deepStrictEqual(st.storyIssues(f), []);
  fs.rmSync(schema);
  assert.strictEqual(st.storiesSchemaVersion(f.dir), 3);
  assert.deepStrictEqual(st.storyIssues(f), []);
});

test('links in the editor: the heading an anchor names', () => {
  const { anchorHeading } = require('../src/links');
  const md = '# Title\n\n#### Scenario: AGE-S-01 Više korisnika jedne agencije\n\n## Story 2 – Upit\n';
  assert.strictEqual(anchorHeading(md, 'scenario-age-s-01-više-korisnika-jedne-agencije'), 'Scenario: AGE-S-01 Više korisnika jedne agencije');
  assert.strictEqual(anchorHeading(md, 'story-2-upit'), 'Story 2 – Upit');
  assert.strictEqual(anchorHeading(md, 'nothing'), '');
});

test('stories: three labelled paragraphs (Story_Purpose, _Details, _EntryPoints), the old one-line and two-line forms still work', () => {
  const st = require('../src/stories');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-story3-'));
  const spec = path.join(dir, 'spec.md');
  const body = '\n**Priority**: P1 · **Sources**: S2\n\nSustav MORA (MUST) ispuniti kriterije prihvaćanja ovog zahtjeva.\n\n#### Scenario: REZ-S-1 Dodavanje\n- **WHEN** vlasnik doda brod\n- **THEN** brod je na popisu\n';
  fs.writeFileSync(spec, '## ADDED Requirements\n\n### Requirement: REZ-R-14 Evidencija brodova\n**Story_Purpose**: Kao vlasnik, želim voditi evidenciju brodova.\n**Story_Details**: Brodove dodajem na istom obrascu.\n**Story_EntryPoints**: Do obrasca dolazim s popisa. Prazan popis brodova vodi me na dodavanje broda.\n' + body
    + '\n### Requirement: REZ-R-15 Posada\n**Story**: Jedan redak priče.\n' + body
    + '\n### Requirement: REZ-R-16 Stari oblik\n**Story**:\nTekst u retku ispod oznake.\n' + body);
  assert.ok(st.hasStories(fs.readFileSync(spec, 'utf8')));
  const [a, b, c] = st.parseStories(spec);
  assert.deepStrictEqual(a.paragraphs, ['Kao vlasnik, želim voditi evidenciju brodova.', 'Brodove dodajem na istom obrascu.', 'Do obrasca dolazim s popisa. Prazan popis brodova vodi me na dodavanje broda.']);
  assert.deepStrictEqual(b.paragraphs, ['Jedan redak priče.']);
  assert.deepStrictEqual(c.paragraphs, ['Tekst u retku ispod oznake.']);
  const page = st.storyPage(a, 1, null);
  assert.ok(page.includes('Kao vlasnik, želim voditi evidenciju brodova.\n\nBrodove dodajem na istom obrascu.\n\nDo obrasca dolazim s popisa. Prazan popis brodova vodi me na dodavanje broda.\n\n### Acceptance criteria'));
  assert.ok(!page.includes('Story_') && !page.includes('Dev notes'));
  assert.ok(st.storyPage(b, 2, null).includes('Jedan redak priče.\n\n### Acceptance criteria'));
  const real = 'D:/Development/RagusaNautica/ERP/openspec/changes/g1-booking-core/specs/fleet/spec.md';
  if (fs.existsSync(real)) {
    const all = st.parseStories(real); const r14 = all.find((s: { id: string }) => s.id === 'REZ-R-14');
    assert.strictEqual(r14.paragraphs.length, 3);
    assert.ok(st.storyPage(r14, 1, null).includes('Prazan popis brodova vodi me na dodavanje broda.'));
    assert.ok(all.some((s: { id: string; paragraphs: string[] }) => s.id === 'REZ-R-15' && s.paragraphs.length === 3));
  }
});
