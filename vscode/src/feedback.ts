// A pull request's review, as LazySpec reads it: its state (open, merged, closed), the verdict (changes requested,
// approved), the reviews, the general comments and the line comments (threads) - one GraphQL answer turned into
// plain data. Also what is new since it was last seen (for the notifications), where each thread is in the change
// (the item at its line), and the agent's prompts. No vscode here: tested on its own.

import * as path from 'path';
import { Change, Entry, itemTitle, Project, readText, searchIndex } from './model';

export interface Note { id: string; author: string; body: string; at: string; url: string }
export interface Review extends Note { state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING' | string }
export interface Thread { id: string; resolved: boolean; outdated: boolean; path: string; line: number; comments: Note[] }
export interface PrState {
  id: string; number: number; url: string; title: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  decision: 'CHANGES_REQUESTED' | 'APPROVED' | 'REVIEW_REQUIRED' | '';
  author: string; viewer: string; repoId: string;
  mergedBy: string; closedBy: string; at: string;
  checks: 'pass' | 'fail' | 'pending' | '';
  reviews: Review[]; comments: Note[]; threads: Thread[];
}

/** One query for all of it: the pull request of a branch (the newest), and who is asking. */
export const PR_QUERY = `query($o: String!, $r: String!, $b: String!) {
  viewer { login }
  repository(owner: $o, name: $r) {
    id
    pullRequests(headRefName: $b, first: 1, orderBy: { field: CREATED_AT, direction: DESC }) { nodes {
      id number url title state reviewDecision author { login }
      mergedBy { login } mergedAt closedAt
      commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      reviews(last: 40) { nodes { id author { login } state body submittedAt url } }
      comments(last: 60) { nodes { id author { login } body createdAt url } }
      reviewThreads(first: 100) { nodes { id isResolved isOutdated path line originalLine
        comments(first: 40) { nodes { id author { login } body createdAt url } } } }
      timelineItems(last: 10, itemTypes: [CLOSED_EVENT, MERGED_EVENT, REOPENED_EVENT]) { nodes {
        __typename ... on ClosedEvent { actor { login } createdAt } ... on MergedEvent { actor { login } createdAt } ... on ReopenedEvent { actor { login } createdAt } } }
    } }
  }
}`;
export const REPLY = `mutation($t: ID!, $b: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $t, body: $b }) { comment { id } } }`;
export const RESOLVE = `mutation($t: ID!) { resolveReviewThread(input: { threadId: $t }) { thread { id } } }`;
export const REOPEN = `mutation($p: ID!) { reopenPullRequest(input: { pullRequestId: $p }) { pullRequest { id } } }`;
export const MERGE = `mutation($p: ID!) { mergePullRequest(input: { pullRequestId: $p, mergeMethod: MERGE }) { pullRequest { id } } }`;
export const COMMENT = `mutation($p: ID!, $b: String!) { addComment(input: { subjectId: $p, body: $b }) { commentEdge { node { id } } } }`;
export const CREATE = `mutation($r: ID!, $base: String!, $head: String!, $t: String!, $b: String!) { createPullRequest(input: { repositoryId: $r, baseRefName: $base, headRefName: $head, title: $t, body: $b }) { pullRequest { id number url } } }`;
export const REPO_QUERY = `query($o: String!, $r: String!) { repository(owner: $o, name: $r) { id } }`;
export const USER_QUERY = `query($l: String!) { user(login: $l) { id } }`;
export const REQUEST = `mutation($p: ID!, $u: [ID!]!) { requestReviews(input: { pullRequestId: $p, userIds: $u, union: true }) { pullRequest { id } } }`;

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const login = (a: Any | null | undefined) => (a && a.login) || 'someone';
const note = (n: Any): Note => ({ id: n.id, author: login(n.author), body: String(n.body || '').trim(), at: n.submittedAt || n.createdAt || '', url: n.url || '' });

/** The GraphQL answer (data) as a PrState; null: the branch has no pull request. */
export function parsePr(data: Any): PrState | null {
  const pr = data?.repository?.pullRequests?.nodes?.[0];
  if (!pr) { return null; }
  const roll = String(pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state || '').toUpperCase();
  const events = (pr.timelineItems?.nodes || []) as Any[];
  const last = (t: string) => [...events].reverse().find(e => e.__typename === t);
  return {
    id: pr.id, number: pr.number, url: pr.url, title: pr.title || '',
    state: pr.state, decision: pr.reviewDecision || '',
    author: login(pr.author), viewer: data?.viewer?.login || '', repoId: data?.repository?.id || '',
    mergedBy: pr.mergedBy ? login(pr.mergedBy) : pr.state === 'MERGED' ? login(last('MergedEvent')?.actor) : '',
    closedBy: pr.state === 'CLOSED' ? login(last('ClosedEvent')?.actor) : '',
    at: pr.mergedAt || pr.closedAt || '',
    checks: !roll ? '' : roll === 'SUCCESS' ? 'pass' : ['FAILURE', 'ERROR'].includes(roll) ? 'fail' : 'pending',
    reviews: (pr.reviews?.nodes || []).map((r: Any) => ({ ...note(r), state: r.state })),
    comments: (pr.comments?.nodes || []).map(note),
    threads: (pr.reviewThreads?.nodes || []).map((t: Any) => ({
      id: t.id, resolved: !!t.isResolved, outdated: !!t.isOutdated, path: t.path, line: t.line || t.originalLine || 0,
      comments: (t.comments?.nodes || []).map(note),
    })),
  };
}

/** Everyone who said something, newest last (reviews with a body or a verdict, general comments, thread comments). */
function allNotes(s: PrState): (Note & { kind: string })[] {
  return [
    ...s.reviews.filter(r => r.body || r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED').map(r => ({ ...r, kind: r.state })),
    ...s.comments.map(c => ({ ...c, kind: 'comment' })),
    ...s.threads.flatMap(t => t.comments.map(c => ({ ...c, kind: 'line' }))),
  ].sort((a, b) => a.at.localeCompare(b.at));
}
export interface Seen { state: string; decision: string; at: string }
/** Where it stood when last seen: its state, its verdict, the time of the newest comment. */
export function seenOf(s: PrState): Seen {
  const notes = allNotes(s);
  return { state: s.state, decision: s.decision, at: notes.length ? notes[notes.length - 1].at : '' };
}
/** What happened since `before` (the user's own comments left out), in words, for notifications. */
export function newEvents(before: Seen | undefined, s: PrState, title: string): string[] {
  const out: string[] = [];
  const me = s.viewer;
  if (before && before.state !== s.state) {
    if (s.state === 'MERGED') { out.push(`${title}: merged${s.mergedBy && s.mergedBy !== me ? ` by ${s.mergedBy}` : ''} - accepted.`); }
    if (s.state === 'CLOSED') { out.push(`${title}: closed without merging${s.closedBy && s.closedBy !== me ? ` by ${s.closedBy}` : ''} - fix it, then Send for review: the pull request opens again.`); }
    if (s.state === 'OPEN' && before.state === 'CLOSED') { out.push(`${title}: the pull request is open again.`); }
  }
  if (before && before.decision !== s.decision) {
    const who = (st: string) => [...new Set(s.reviews.filter(r => r.state === st && r.author !== me).map(r => r.author))].join(', ');
    const open = s.threads.filter(t => !t.resolved).length;
    if (s.decision === 'CHANGES_REQUESTED') { out.push(`${who('CHANGES_REQUESTED') || 'A reviewer'} asked for changes in ${title}${open ? `: ${open} open comment${open === 1 ? '' : 's'}` : ''}.`); }
    if (s.decision === 'APPROVED') { out.push(`${who('APPROVED') || 'A reviewer'} approved ${title}.`); }
  }
  const since = before?.at || '';
  for (const n of allNotes(s).filter(x => x.author !== me && (!before || x.at > since))) {
    if (n.kind === 'APPROVED' || n.kind === 'CHANGES_REQUESTED') { if (!n.body) { continue; } }
    const text = n.body.replace(/\s+/g, ' ');
    out.push(`${n.author} on ${title}: "${text.length > 90 ? text.slice(0, 87) + '...' : text}"`);
  }
  // The first time (nothing seen yet): no flood of old comments, only where it stands.
  return before ? out : [];
}

/** A thread's place in the change: its file (from the repository's top) and the item at its line. */
export function threadItem(p: Project, gitTop: string, t: Thread): { file: string; entry: Entry | null } {
  const file = path.join(gitTop, t.path);
  const entries = searchIndex(p, false).filter(e => path.resolve(e.path).toLowerCase() === path.resolve(file).toLowerCase() && e.line <= t.line);
  const entry = entries.sort((a, b) => b.line - a.line)[0] || null;
  return { file, entry };
}
/** The commented line itself (the thread's line in the file as it is now). */
export function threadLine(file: string, line: number): string {
  return (readText(file).replace(/\r/g, '').split('\n')[line - 1] || '').trim();
}

const RULES = [
  'Answer it in the document itself: write the decision or the missing analysis into the text (a requirement, a scenario, a section), not only in a reply.',
  'Keep the OpenSpec format (`openspec instructions <document> --change <change>` gives its template and rules); bring the documents written from it up to date (design, tasks).',
  'A question only the client can answer: add it to openspec/changes/<change>/open-questions.md instead, under its own heading.',
  "Don't change the change's .openspec.yaml.",
];
/** The agent's prompt for one thread. */
export function threadPrompt(c: Change, t: Thread, where: string, line: string): string {
  return [
    `# LazySpec: review feedback on the change ${c.name} (${itemTitle(c)})`, '',
    `A reviewer commented on ${t.path}${t.line ? ` line ${t.line}` : ''}${where ? ` (${where})` : ''}:`, '',
    ...(line ? [`> ${line}`, ''] : []),
    ...t.comments.map(n => `**${n.author}:** ${n.body}`), '',
    ...RULES.map(r => `- ${r.replace(/<change>/g, c.name)}`), '',
    `Then run \`openspec validate ${c.name} --strict --no-interactive\` and fix what it reports.`,
  ].join('\n');
}
/** The agent's prompt for all of it, with a short reply per thread written to `repliesRel` (thread id -> text). */
export function allPrompt(c: Change, s: PrState, items: { t: Thread; where: string; line: string }[], repliesRel: string): string {
  const reviews = s.reviews.filter(r => r.body && r.state !== 'APPROVED');
  return [
    `# LazySpec: review feedback on the change ${c.name} (${itemTitle(c)}) - pull request #${s.number}`, '',
    ...(reviews.length ? ['## The reviews', '', ...reviews.map(r => `**${r.author}** (${r.state.toLowerCase().replace('_', ' ')}): ${r.body}`), ''] : []),
    '## The comments on lines', '',
    ...items.flatMap(({ t, where, line }) => [`### Thread ${t.id} - ${t.path}${t.line ? ` line ${t.line}` : ''}${where ? ` (${where})` : ''}`, ...(line ? [`> ${line}`] : []), ...t.comments.map(n => `**${n.author}:** ${n.body}`), '']),
    '## What to do', '',
    ...RULES.map(r => `- ${r.replace(/<change>/g, c.name)}`),
    `- At the end write ${repliesRel}: a JSON object, each thread id above -> one or two sentences replying to the reviewer (what you changed, or that it went to the open questions), in the language of their comment.`, '',
    `Then run \`openspec validate ${c.name} --strict --no-interactive\` and fix what it reports.`,
  ].join('\n');
}
/** The replies the agent wrote (thread id -> text); empty when there is no such file. */
export function readReplies(file: string): Record<string, string> {
  try { const o = JSON.parse(readText(file)); return o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {}; } catch { return {}; }
}
/** owner/repo from a GitHub remote URL (ssh or https); null: not GitHub. */
export function repoOf(url: string): { owner: string; repo: string } | null {
  const m = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}
