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
  assert.ok(page.includes('### Dev notes\n\n- **Sources:** D5\n- **Routes:**\n  - `POST /api/bookings/{id}/approve` — Vlasnik'));
  const ov = st.overviewPage(stories, f);
  assert.ok(ov.includes('2. **[Upit i odluka vlasnika](#story-2--upit-i-odluka-vlasnika)** · P1 — Agencija šalje upit.'));
  assert.ok(ov.includes('### Problem'));
  assert.deepStrictEqual(st.storyIssues(f), []);
  fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8').replace('**Story**: Agencija', 'Ova priča: Agencija').replace('- **THEN** upit čeka vlasnika', '- **THEN** upit čeka vlasnika\n- **E1 – x**: y → z'));
  const issues = st.storyIssues(f).join('\n');
  assert.ok(issues.includes('AGE-R-03 Upit i odluka vlasnika: no "**Story**:" paragraph'), issues);
  assert.ok(issues.includes('priča'), issues);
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
