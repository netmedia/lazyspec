import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { allPrompt, newEvents, parsePr, readReplies, repoOf, seenOf, threadItem, threadPrompt } from '../src/feedback';
import { Project } from '../src/model';

const repo = path.resolve(__dirname, '..', '..', '..');
const env = { PATH: '' } as NodeJS.ProcessEnv;

/** A GraphQL answer as GitHub gives it: Ana asked for changes, two line comments (one resolved), a general one. */
function answer(over: Record<string, unknown> = {}) {
  return {
    viewer: { login: 'po' },
    repository: {
      id: 'R1', pullRequests: { nodes: [{
        id: 'PR1', number: 14, url: 'https://github.com/netmedia/x/pull/14', title: 'docs: Add user sign-up', state: 'OPEN', reviewDecision: 'CHANGES_REQUESTED',
        author: { login: 'po' }, mergedBy: null, mergedAt: null, closedAt: null,
        commits: { nodes: [{ commit: { statusCheckRollup: { state: 'SUCCESS' } } }] },
        reviews: { nodes: [{ id: 'RV1', author: { login: 'ana' }, state: 'CHANGES_REQUESTED', body: 'The failure path is missing.', submittedAt: '2026-12-05T09:00:00Z', url: 'u' }] },
        comments: { nodes: [{ id: 'C1', author: { login: 'marko' }, body: 'Who signs this off?', createdAt: '2026-12-05T09:05:00Z', url: 'u' }] },
        reviewThreads: { nodes: [
          { id: 'T1', isResolved: false, isOutdated: false, path: 'examples/acme-portal/openspec/changes/01-add-user-signup/specs/user-accounts/spec.md', line: 4, originalLine: 4, comments: { nodes: [{ id: 'TC1', author: { login: 'ana' }, body: 'Why 12 characters?', createdAt: '2026-12-05T09:01:00Z', url: 'u' }] } },
          { id: 'T2', isResolved: true, isOutdated: true, path: 'examples/acme-portal/openspec/changes/01-add-user-signup/tasks.md', line: 3, originalLine: 3, comments: { nodes: [{ id: 'TC2', author: { login: 'ana' }, body: 'ok', createdAt: '2026-12-05T08:00:00Z', url: 'u' }] } },
        ] },
        timelineItems: { nodes: [] },
        ...over,
      }] },
    },
  };
}

test('a pull request read: state, verdict, checks, reviews, comments, threads', () => {
  const s = parsePr(answer())!;
  assert.strictEqual(s.number, 14);
  assert.strictEqual(s.state, 'OPEN');
  assert.strictEqual(s.decision, 'CHANGES_REQUESTED');
  assert.strictEqual(s.checks, 'pass');
  assert.strictEqual(s.viewer, 'po');
  assert.deepStrictEqual(s.threads.map(t => [t.id, t.resolved, t.outdated, t.line]), [['T1', false, false, 4], ['T2', true, true, 3]]);
  assert.strictEqual(s.reviews[0].body, 'The failure path is missing.');
  assert.strictEqual(parsePr({ repository: { pullRequests: { nodes: [] } } }), null, 'no pull request');
});

test('what is new: nothing the first time; then the verdict, merged or closed, and others\' comments (not mine)', () => {
  const s = parsePr(answer())!;
  assert.deepStrictEqual(newEvents(undefined, s, 'Sign-up'), [], 'the first look: where it stands, no flood');
  const before = { state: 'OPEN', decision: 'REVIEW_REQUIRED', at: '2026-12-05T08:30:00Z' };
  const ev = newEvents(before, s, 'Sign-up');
  assert.ok(ev[0].startsWith('ana asked for changes in Sign-up: 1 open comment'), ev[0]);
  assert.ok(ev.some(e => e.includes('marko on Sign-up: "Who signs this off?"')));
  assert.ok(ev.some(e => e.includes('ana on Sign-up: "Why 12 characters?"')));
  assert.ok(!ev.some(e => e.includes('"ok"')), 'older than what was seen');
  assert.deepStrictEqual(newEvents(seenOf(s), s, 'Sign-up'), [], 'seen: nothing new');
  const mine = parsePr(answer({ comments: { nodes: [{ id: 'C2', author: { login: 'po' }, body: 'Fixed.', createdAt: '2026-12-05T10:00:00Z', url: 'u' }] } }))!;
  assert.ok(!newEvents(seenOf(s), mine, 'Sign-up').some(e => e.includes('Fixed.')), 'my own comment: not told');
  const merged = parsePr(answer({ state: 'MERGED', mergedBy: { login: 'ana' }, reviewDecision: 'APPROVED' }))!;
  assert.ok(newEvents(seenOf(s), merged, 'Sign-up')[0].includes('merged by ana - accepted'));
  const closed = parsePr(answer({ state: 'CLOSED', timelineItems: { nodes: [{ __typename: 'ClosedEvent', actor: { login: 'ana' }, createdAt: '2026-12-05T11:00:00Z' }] } }))!;
  assert.ok(newEvents(seenOf(s), closed, 'Sign-up')[0].includes('closed without merging by ana - fix it, then Send for review'));
});

test('a thread on its item (the requirement at its line); the prompts; the replies; the repository', () => {
  const p = new Project(path.join(repo, 'examples', 'acme-portal'), env).load();
  const s = parsePr(answer())!;
  const { entry } = threadItem(p, repo, s.threads[0]);
  assert.ok(entry && entry.kind === 'req', 'on a requirement');
  const c = p.changes.find(x => x.name === '01-add-user-signup')!;
  const one = threadPrompt(c, s.threads[0], 'Requirement: Self sign-up', 'passwords of at least 12 characters');
  assert.ok(one.includes('Why 12 characters?') && one.includes("Don't change the change's .openspec.yaml") && one.includes('openspec validate 01-add-user-signup'));
  const all = allPrompt(c, s, [{ t: s.threads[0], where: '', line: '' }], '.lazyspec/prompts/r.replies.json');
  assert.ok(all.includes('The failure path is missing.') && all.includes('Thread T1') && all.includes('.lazyspec/prompts/r.replies.json'));
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-fb-')), 'r.json');
  fs.writeFileSync(f, JSON.stringify({ T1: 'Twelve is the policy; added to the requirement.', T9: 3 }));
  assert.deepStrictEqual(readReplies(f), { T1: 'Twelve is the policy; added to the requirement.' });
  assert.deepStrictEqual(readReplies(f + '.none'), {});
  assert.deepStrictEqual(repoOf('git@github.com:netmedia/nava_ws.git'), { owner: 'netmedia', repo: 'nava_ws' });
  assert.deepStrictEqual(repoOf('https://github.com/netmedia/lazyspec'), { owner: 'netmedia', repo: 'lazyspec' });
  assert.strictEqual(repoOf('https://dev.azure.com/x/y/_git/z'), null);
});
