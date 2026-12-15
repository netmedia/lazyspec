// @vitest-environment node
// Exercise the real readonly TODO sources and annotation sidecars in an isolated project.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { load } from 'js-yaml';
import { AnnotationProject } from './bookmarksStorage';
import { collectTodoMarks, importNetmediaTodo } from './bookmarksTodoImport';
import { parseTodoChecklist, parseTodoLegacy } from './bookmarksTodoFormat';
import { annotationProjection } from './bookmarksProjection';

vi.mock('vscode', () => ({
  Uri: { file: (fsPath: string) => ({ fsPath, toString: () => pathToFileURL(fsPath).toString() }) },
  workspace: { textDocuments: [], decode: async (bytes: Uint8Array) => new TextDecoder().decode(bytes) },
}));

const legacyName = 'question-08d396e8-87c9-430c-ab26-61c8bd5f9249.md';
function legacy(file: string, note = 'Legacy note\n\nSecond paragraph') {
  const selected = 'Shared quote\nSecond line';
  const meta = { id: legacyName.slice(9, -3), kind: 'question', file, resolved: true, anchor: { text: selected }, origin: { line: 5 } };
  return `---\n${JSON.stringify(meta)}\n---\n\n# Question\n\nFile location\n\n## Note\n\n${note}\n\n## Selected text\n\n\`\`\`\n${selected}\n\`\`\`\n`;
}

let temp: string, root: string, privateStore: string, project: AnnotationProject;
function store() {
  return new AnnotationProject(root, 'docs', path.join(temp, 'home'), vi.fn(), vi.fn(), async () => 'Local User');
}
async function write(folder: string, name: string, content: string) {
  await fs.mkdir(folder, { recursive: true });
  const filename = path.join(folder, name);
  await fs.writeFile(filename, content);
  return filename;
}
beforeEach(async () => {
  temp = await fs.mkdtemp(path.join(tmpdir(), 'md-todo-import-'));
  root = path.join(temp, 'project');
  await fs.mkdir(root);
  privateStore = path.join(temp, 'globalStorage', 'netmedia.todo', 'review-marks');
  project = store();
  await project.ready;
});
afterEach(async () => {
  project.dispose();
  await project.flush();
  await fs.rm(temp, { recursive: true, force: true });
});

describe('Netmedia TODO formats', () => {
  it('parses compact project checklists, checkbox status, missing and empty notes', () => {
    const source = '\uFEFF# Bug\r\n\r\n## `sub/a b.MARKDOWN`\r\n- [X] 12 — Check · "say "hi"" (not found)\r\n' +
      '- [ ] ? — · "unknown line"\r\n- [ ] 9 — Case (not found) appears in the note';
    expect(parseTodoChecklist('bug', source)).toEqual([
      { kind: 'bug', file: 'sub/a b.MARKDOWN', line: 12, note: 'Check', quote: 'say "hi"', resolved: true },
      { kind: 'bug', file: 'sub/a b.MARKDOWN', line: undefined, note: '', quote: 'unknown line', resolved: false },
      { kind: 'bug', file: 'sub/a b.MARKDOWN', line: 9, note: 'Case (not found) appears in the note', quote: '', resolved: false },
    ]);
  });

  it('parses legacy JSON frontmatter and its multiline Markdown note', () => {
    expect(parseTodoLegacy(legacyName, legacy('doc.md').replaceAll('\n', '\r\n'))).toEqual({
      kind: 'question', file: 'doc.md', note: 'Legacy note\n\nSecond paragraph', quote: 'Shared quote', line: 5, resolved: true,
    });
    expect(parseTodoLegacy('question-bad.md', legacy('doc.md'))).toBeUndefined();
  });

  it('reads legacy files in both workspace folders and private files with scoped file URIs', async () => {
    const markdown = path.join(root, 'notes', 'a b.markdown');
    await write(path.join(root, '.todo'), legacyName, legacy('first.md'));
    await write(path.join(root, '.todo.netmedia'), legacyName, legacy('second.md'));
    await write(privateStore, legacyName, legacy(pathToFileURL(path.join(root, 'old.md')).toString()));
    await write(privateStore, 'todo.md',
      `# Todo\n## ${pathToFileURL(markdown)}\n- [ ] 4 — Private note · "where"\n` +
      `## ${pathToFileURL(path.join(temp, 'outside.md'))}\n- [ ] 3 — Other project · "outside"\n` +
      '## https://example.test/other.md\n- [ ] 4 — Other scheme · "outside"\n');
    const { marks } = await collectTodoMarks(root, privateStore);
    expect(marks.map(({ source }) => path.relative(root, source))).toEqual([
      path.join('notes', 'a b.markdown'), 'first.md', 'second.md', 'old.md',
    ]);
    expect(marks[0].mark).toMatchObject({ note: 'Private note', line: 4, quote: 'where' });
  });
});

it('imports Markdown once across all stores, counts code separately, and leaves original bytes untouched', async () => {
  const source = await write(root, 'guide.md', 'Shared quote once\n\nIntro text\n\n**Shared quote** here\n');
  const current = '# Question\n## guide.md\n- [x] 5 — Legacy note Second paragraph · "Shared quote"\n' +
    '## lib.ts\n- [ ] 4 — Code · "const x"\n- [ ] 6 — More code · "const y"\n' +
    '## ../outside.md\n- [ ] 4 — Outside · "wrong"\n';
  const workspace = await write(path.join(root, '.todo'), 'question.md', current);
  const old = await write(path.join(root, '.todo.netmedia'), legacyName, legacy('guide.md'));
  const privateText = `# Bug\n## ${pathToFileURL(source)}\n- [ ] 2 — Private bug · "quote that vanished"\n`;
  const privateFile = await write(privateStore, 'bug.md', privateText);
  const run = (store: AnnotationProject) => importNetmediaTodo(store, privateStore, () => true, false);
  expect(await run(project)).toEqual({ added: 2, known: 0, skipped: 2, skippedFiles: 1 });
  expect(await importNetmediaTodo(project, privateStore, () => true, true)).toBeUndefined();
  const question = [...project.rows.values()].find(row => row.anchor?.type === 'question')!;
  expect(question.anchor).toMatchObject({ index: 2, status: 'resolved', quote: { exact: 'Shared quote' } });
  expect(question.anchor?.detached).toBeUndefined();
  const bug = [...project.rows.values()].find(row => row.anchor?.type === 'bug')!;
  expect(bug.anchor).toMatchObject({ lineHint: 2, detached: true, status: 'open', quote: { exact: 'quote that vanished' } });
  expect(load(question.raw!.split(/^---$/m)[1])).toMatchObject({ author: 'Netmedia TODO import', updatedBy: 'Netmedia TODO import', file: 'guide.md', status: 'resolved' });
  const reopen = store();
  try {
    await reopen.ready;
    expect(reopen.rows.size).toBe(2);
    expect(reopen.rows.get(question.anchor!.id)?.anchor?.status).toBe('resolved');
    expect(await run(reopen)).toEqual({ added: 0, known: 2, skipped: 2, skippedFiles: 1 });
    reopen.put(question.source, question.anchor!.id, { ...question.anchor!, note: 'Edited locally' });
    reopen.put(bug.source, bug.anchor!.id);
    await reopen.flush();
    expect(await run(reopen)).toMatchObject({ added: 0, known: 2 });
    expect(reopen.rows.get(question.anchor!.id)?.anchor?.note).toBe('Edited locally');
    expect(reopen.rows.has(bug.anchor!.id)).toBe(false);
  } finally { reopen.dispose(); await reopen.flush(); }
  const ledger = JSON.parse(await fs.readFile(path.join(project.dir, '..', 'imported.json'), 'utf8'));
  expect(ledger.netmediaTodo).toEqual(expect.arrayContaining([question.anchor!.id, bug.anchor!.id]));
  expect(await Promise.all([workspace, old, privateFile].map(file => fs.readFile(file, 'utf8'))))
    .toEqual([current, legacy('guide.md'), privateText]);
});

it('serializes competing imports into a single copy', async () => {
  await write(path.join(root, '.todo'), 'todo.md', '# TODO\n## missing.md\n- [x] 2 — Find the file · "quote"\n');
  const other = store();
  try {
    const importInto = (store: AnnotationProject) => importNetmediaTodo(store, privateStore, () => true, false);
    const results = await Promise.all([importInto(project), importInto(other)]);
    expect(results.map(result => result?.added).sort()).toEqual([0, 1]);
    expect((await fs.readdir(project.dir)).filter(name => name.endsWith('.md'))).toHaveLength(1);
  } finally { other.dispose(); await other.flush(); }
});

it('uses the original line hint when identical quotes occur twice', async () => {
  const projection = await annotationProjection('---\r\ntitle: Guide\r\n---\r\n\r\nRepeat light\r\n\r\nRepeat light\r\n');
  const anchor = projection.importMark('one', { kind: 'todo', file: 'guide.md', note: '', quote: 'Repeat', line: 7, resolved: false });
  expect(anchor).toMatchObject({ index: 1, quote: { exact: 'Repeat' }, status: 'open' });
});
