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
