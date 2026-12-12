// Template helpers: where `.templates` folders are looked for, title/description of a template, placeholder filling.
import { describe, it, expect } from 'vitest';
import { fillTemplate, prettifyName, templateDirs, templateMeta, today } from '../src/shared/templates';

describe('templateDirs', () => {
  it('walks from the document folder up to its workspace root, then adds the other roots', () => {
    expect(templateDirs('/w/a/b', ['/w', '/other'])).toEqual(['/w/a/b/.templates', '/w/a/.templates', '/w/.templates', '/other/.templates']);
  });
  it('stops at the workspace root (never looks above it)', () => {
    expect(templateDirs('/w', ['/w'])).toEqual(['/w/.templates']);
    expect(templateDirs('/w/a', ['/w']).includes('/.templates')).toBe(false);
  });
  it('a document outside every workspace gets its own folder plus the roots', () => {
    expect(templateDirs('/x/y', ['/w'])).toEqual(['/x/y/.templates', '/w/.templates']);
    expect(templateDirs('/x/y', [])).toEqual(['/x/y/.templates']);
  });
  it('picks the innermost root and dedupes', () => {
    expect(templateDirs('/w/pkg/doc', ['/w', '/w/pkg'])).toEqual(['/w/pkg/doc/.templates', '/w/pkg/.templates', '/w/.templates']);
    expect(templateDirs('/w/', ['/w/'])).toEqual(['/w/.templates']);
  });
});

describe('templateMeta', () => {
  it('prettifies the file name', () => {
    expect(prettifyName('product-spec.md')).toBe('Product spec');
    expect(prettifyName('meeting_notes.MD')).toBe('Meeting notes');
  });
  it('uses frontmatter title and description', () => {
    const m = templateMeta('---\ntitle: "Decision record"\ndescription: Context and outcome\n---\n# Body\n', 'x.md');
    expect(m).toEqual({ title: 'Decision record', description: 'Context and outcome' });
  });
  it('falls back to the file name and the first line of text', () => {
    expect(templateMeta('\n## Attendees\n\n- one\n', 'meeting-notes.md')).toEqual({ title: 'Meeting notes', description: 'Attendees' });
    expect(templateMeta('---\nowner: me\n---\n\nProblem statement here.\n', 'a.md').description).toBe('Problem statement here.');
    expect(templateMeta('', 'empty.md')).toEqual({ title: 'Empty', description: '' });
  });
  it('clips the description to 100 characters', () => {
    expect(templateMeta('x'.repeat(300), 'a.md').description).toHaveLength(100);
  });
});

describe('fillTemplate', () => {
  it('drops frontmatter and fills date and title', () => {
    const out = fillTemplate('---\ntitle: T\n---\n# {{title}}\n\nOn {{date}} and {{ date }}.\n', { date: '2026-11-22', title: 'Plan' });
    expect(out).toBe('# Plan\n\nOn 2026-11-22 and 2026-11-22.\n');
  });
  it('empty title, and no special replacement patterns', () => {
    expect(fillTemplate('[{{title}}]', { date: 'd', title: '' })).toBe('[]');
    expect(fillTemplate('{{title}}', { date: 'd', title: "$& $1" })).toBe('$& $1');
  });
  it('today is YYYY-MM-DD', () => {
    expect(today(new Date(2026, 10, 2))).toBe('2026-11-02');
  });
});
