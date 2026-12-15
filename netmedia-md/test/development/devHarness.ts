// Mock VS Code bridge and sample document for the standalone browser harness.
import type { BookmarkAnchor, HostMessage, WebviewMessage } from '../../src/protocol';

declare global {
  interface Window { acquireVsCodeApi: () => { postMessage(message: WebviewMessage): void } }
}

type Reply = {
  [T in Extract<HostMessage, { requestId: number }>['type']]: Omit<Extract<HostMessage, { type: T }>, 'requestId'>;
}[Extract<HostMessage, { requestId: number }>['type']];

const themes = {
  light: { '--vscode-charts-purple': '#652d90', '--vscode-charts-blue': '#1a85ff', '--vscode-charts-green': '#388a34', '--vscode-charts-orange': '#d18616', '--vscode-charts-red': '#e51400', '--vscode-charts-yellow': '#bf8803', '--vscode-editorInfo-foreground': '#1a85ff', '--vscode-editorWarning-foreground': '#bf8803', '--vscode-editorError-foreground': '#e51400', '--vscode-editor-background': '#ffffff', '--vscode-editor-foreground': '#1f2328', '--vscode-foreground': '#1f2328', '--vscode-descriptionForeground': '#656d76', '--vscode-panel-border': '#d0d7de', '--vscode-textLink-foreground': '#0a58ca', '--vscode-textLink-activeForeground': '#08408f', '--vscode-textCodeBlock-background': '#f1f3f5', '--vscode-textBlockQuote-border': '#c5ccd3', '--vscode-editor-selectionBackground': '#add6ff', '--vscode-focusBorder': '#0090f1', '--vscode-button-background': '#0e639c', '--vscode-button-foreground': '#fff', '--vscode-quickInput-background': '#f3f3f3', '--vscode-quickInput-foreground': '#1f2328', '--vscode-widget-border': '#c8c8c8', '--vscode-list-activeSelectionBackground': '#0060c0', '--vscode-list-activeSelectionForeground': '#fff', '--vscode-list-hoverBackground': '#e8e8e8', '--vscode-input-background': '#fff', '--vscode-input-foreground': '#1f2328', '--vscode-input-border': '#c8c8c8', '--vscode-input-placeholderForeground': '#a0a0a0', '--vscode-editorGroupHeader-tabsBackground': '#f3f3f3', '--vscode-font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', '--vscode-editor-font-family': 'Menlo, monospace' },
  dark: { '--vscode-charts-purple': '#b180d7', '--vscode-charts-blue': '#3794ff', '--vscode-charts-green': '#89d185', '--vscode-charts-orange': '#d18616', '--vscode-charts-red': '#f14c4c', '--vscode-charts-yellow': '#cca700', '--vscode-editorInfo-foreground': '#3794ff', '--vscode-editorWarning-foreground': '#cca700', '--vscode-editorError-foreground': '#f14c4c', '--vscode-editor-background': '#1e1e1e', '--vscode-editor-foreground': '#d4d4d4', '--vscode-foreground': '#cccccc', '--vscode-descriptionForeground': '#9d9d9d', '--vscode-panel-border': '#3c3c3c', '--vscode-textLink-foreground': '#4daafc', '--vscode-textLink-activeForeground': '#74bdfc', '--vscode-textCodeBlock-background': '#2a2a2a', '--vscode-textBlockQuote-border': '#555', '--vscode-editor-selectionBackground': '#264f78', '--vscode-focusBorder': '#007fd4', '--vscode-button-background': '#0e639c', '--vscode-button-foreground': '#fff', '--vscode-quickInput-background': '#252526', '--vscode-quickInput-foreground': '#ccc', '--vscode-widget-border': '#454545', '--vscode-list-activeSelectionBackground': '#04395e', '--vscode-list-activeSelectionForeground': '#fff', '--vscode-list-hoverBackground': '#2a2d2e', '--vscode-input-background': '#3c3c3c', '--vscode-input-foreground': '#ccc', '--vscode-input-border': '#3c3c3c', '--vscode-input-placeholderForeground': '#888', '--vscode-editorGroupHeader-tabsBackground': '#252526', '--vscode-font-family': '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', '--vscode-editor-font-family': 'Menlo, monospace' },
};
function setTheme(n: keyof typeof themes) {
  for (const [k, v] of Object.entries(themes[n])) document.documentElement.style.setProperty(k, v);
  document.documentElement.dataset.theme = n;
  document.body.classList.remove('vscode-light', 'vscode-dark', 'vscode-high-contrast', 'vscode-high-contrast-light');
  document.body.classList.add('vscode-' + n);
}
const params = new URLSearchParams(location.search);
const benchmark = params.has('benchmark');
setTheme(params.get('theme') === 'dark' ? 'dark' : 'light');
if (params.has('diagram')) document.getElementById('editor')!.dataset.mode = 'diagram';
if (params.has('wishlist') || params.has('edit') || benchmark) document.getElementById('editor')!.dataset.mode = 'edit';
if (params.has('clean')) document.head.insertAdjacentHTML('beforeend', '<style>#bar,#log{display:none}</style>');
document.getElementById('theme')!.onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

const SAMPLE = `---
title: Quarterly plan
tags: [planning, q4]
owner: Ivan Strigo
---

# Q4 Platform Plan

This document outlines the **goals**, *milestones* and open risks for the fourth quarter. It is written in plain markdown and kept in git, so every change is reviewable — see the [roadmap](roadmap.md) for context, press <kbd>⌘</kbd> <kbd>K</kbd> to search, or check the footnote[^1].

## Goals

We commit to three outcomes this quarter:

1. Ship the new billing service
   1. Migrate existing customers
   2. Retire the legacy invoicing job
2. Cut median page load below **1.2 s**
3. Hire two backend engineers

### Principles

- Prefer boring, proven technology
  - Postgres over a new datastore
    - Unless the access pattern truly demands it
- Every service has an owner and a runbook
- ~~Big-bang releases~~ — ship behind flags instead

### Checklist

- [x] Draft the plan
- [x] Review with the team
- [ ] Sign-off from finance
- [ ] Publish to the wiki

## Milestones

| Milestone | Owner | Due | Budget (€) |
|:----------|:------|:---:|-----------:|
| Billing beta | Ana | Oct 15 | 12,400 |
| Data migration | Marko | Nov 02 | 8,750 |
| Performance sprint | Iva | Nov 20 | 4,200 |
| General availability | Ana | Dec 10 | 2,000 |

> Simplicity is prerequisite for reliability. — Edsger W. Dijkstra

> [!NOTE]
> The billing beta is limited to customers on the annual plan.

> [!WARNING]
> The legacy job must keep running until every invoice is migrated.

## Implementation

The service exposes one endpoint, \`POST /invoices\`, with idempotent retries:

\`\`\`ts
export async function createInvoice(req: InvoiceRequest): Promise<Invoice> {
  const existing = await db.invoices.findByKey(req.idempotencyKey);
  if (existing) return existing; // safe retry
  return db.invoices.insert({ ...req, status: 'draft', createdAt: new Date() });
}
\`\`\`

---

<div align="center">Raw HTML stays exactly as written.</div>

$$
\\text{availability} = \\frac{\\text{uptime}}{\\text{uptime} + \\text{downtime}}
$$

\`\`\`mermaid
flowchart LR
  Draft --> Review --> Publish
\`\`\`

\`\`\`mermaid
flowchart TD
    start(["Purchase needed"]) --> req["Submit purchase request"]
    req --> amt{"Amount over 5,000?"}
    amt -->|No| mgr["Line manager approves"]
    amt -->|Yes| cfo[["CFO approval"]]
    mgr --> po@{ shape: doc, label: "Purchase order" }
    cfo --> po
    po --> erp[("ERP")]
    po --> done(["Request closed"])
\`\`\`

[^1]: Numbers are estimates as of October 1.

Questions go to the platform channel.
`;
const compare = new URLSearchParams(location.search).has('compare');
if (compare) document.getElementById('editor')!.dataset.mode = 'compare';
const log = document.getElementById('log')!;
let draft: { pendingMarkdown?: string } | undefined;
const bookmarks = new Map<string, BookmarkAnchor>();
let bookmarkRevision = 0;
const publishBookmarks = () => {
  const data: HostMessage = { type: 'bookmarksState', revision: bookmarkRevision++, anchors: [...bookmarks.values()] };
  setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
};
window.acquireVsCodeApi = () => ({
  ...(benchmark ? {
    getState: () => draft,
    setState: (state: typeof draft) => { draft = state; },
  } : {}),
  postMessage(m) {
    if (!benchmark) {
      log.textContent += JSON.stringify(m).slice(0, 220) + '\n'; log.scrollTop = 1e9;
    }
    if (benchmark && m.type === 'edit' && m.revision !== undefined) {
      const data: HostMessage = { type: 'editAccepted', revision: m.revision };
      setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
    }
    if (m.type === 'ready' && document.getElementById('editor')?.dataset.mode === 'edit') publishBookmarks();
    if (m.type === 'bookmarkPut') {
      bookmarks.set(m.anchor.id, m.anchor);
      publishBookmarks();
    } else if (m.type === 'bookmarkRemove') {
      bookmarks.delete(m.id);
      publishBookmarks();
    }
    if (m.type === 'ready' && !benchmark) {
      const data: HostMessage = compare ? {
        type: 'compareDocument', original: SAMPLE,
        modified: SAMPLE.replace('three outcomes', 'four outcomes').replace('3. Hire two backend engineers\n', '')
          .replace('### Principles', '### Ownership\n\nThe platform team owns the release.\n\n### Principles')
          .replace('> Simplicity is prerequisite for reliability. — Edsger W. Dijkstra\n\n', ''),
        originalBase: '', modifiedBase: '', canOpenDocument: true, syncScroll: localStorage.getItem('compareScroll') !== 'false',
        autoJump: params.get('autoJump') !== 'false',
      } : { type: 'update', markdown: SAMPLE, version: 1 };
      setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
    }
    if (compare && m.type === 'compareScroll') localStorage.setItem('compareScroll', String(m.enabled));
    if (m.type === 'listPages') setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'pages', requestId: m.requestId, pages: [
      { title: 'roadmap', detail: 'plans/roadmap.md', href: 'plans/roadmap.md' },
      { title: 'billing-service', detail: 'docs/billing-service.md', href: 'docs/billing-service.md' },
      { title: 'onboarding', detail: 'team/onboarding.md', href: 'team/onboarding.md' },
      { title: 'README', detail: 'README.md', href: 'README.md' },
    ] } })), 60);
    const reply = (data: Reply) => {
      if ('requestId' in m) setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data: { requestId: m.requestId, ...data } })), 40);
    };
    if (m.type === 'getLinkInfo') {
      const h = m.href;
      if (/^https?:/.test(h)) reply({ type: 'linkInfo', info: { kind: 'web', href: h, exists: true, title: new URL(h).host, detail: h } });
      else if (h.startsWith('#')) reply({ type: 'linkInfo', info: { kind: 'anchor', href: h, exists: true, title: h.slice(1) } });
      else if (/missing|billing\.md/.test(h)) reply({ type: 'linkInfo', info: { kind: 'page', href: h, exists: false, detail: h, suggestions: [{ title: 'billing-service', detail: 'docs/billing-service.md', href: 'docs/billing-service.md' }, { title: 'onboarding', detail: 'team/onboarding.md', href: 'team/onboarding.md' }] } });
      else reply({ type: 'linkInfo', info: { kind: 'page', href: h, exists: true, title: 'Q4 Roadmap', detail: 'plans/roadmap.md', snippet: 'Billing service ships in November; the legacy invoicing job retires after migration.' } });
    }
    if (m.type === 'listLinkTargets') reply({ type: 'linkTargets', targets: [
      { kind: 'page', title: 'roadmap', detail: 'plans/roadmap.md', href: 'plans/roadmap.md' },
      { kind: 'page', title: 'billing-service', detail: 'docs/billing-service.md', href: 'docs/billing-service.md' },
      { kind: 'page', title: 'onboarding', detail: 'team/onboarding.md', href: 'team/onboarding.md' },
      { kind: 'page', title: 'roadmap', detail: 'archive/2024/roadmap.md', href: 'archive/2024/roadmap.md' },
      { kind: 'image', title: 'roadmap-timeline.png', detail: 'assets/roadmap-timeline.png', href: 'assets/roadmap-timeline.png' },
      { kind: 'file', title: 'roadmap-board.pdf', detail: 'docs/roadmap-board.pdf', href: 'docs/roadmap-board.pdf' },
    ] });
    if (m.type === 'checkLinks') reply({ type: 'linksChecked', missing: m.hrefs.filter((h) => /missing|billing\.md/.test(h)) });
    if (m.type === 'listBacklinks') reply({ type: 'backlinks', links: [
      { title: 'Q4 Roadmap', detail: 'plans/roadmap.md', href: 'plans/roadmap.md', snippet: 'Scope and owners are in the platform plan, updated weekly.' },
      { title: 'Billing service', detail: 'docs/billing-service.md', href: 'docs/billing-service.md', snippet: 'Milestones follow the platform plan; see the migration checklist.' },
    ] });
    if (m.type === 'listTemplates') reply({ type: 'templates', templates: [
      { title: 'Product spec', detail: '.templates/product-spec.md', path: '.templates/product-spec.md', description: 'Problem, goals, scope, open questions' },
      { title: 'Meeting notes', detail: '.templates/meeting-notes.md', path: '.templates/meeting-notes.md', description: 'Attendees, decisions, action items' },
      { title: 'Decision record', detail: '.templates/decision-record.md', path: '.templates/decision-record.md', description: 'Context, decision, consequences' },
    ] });
    if (m.type === 'readTemplate') reply({ type: 'template', markdown: '## Attendees\n\n- \n\n## Decisions\n\n- \n\n## Action items\n\n- [ ] \n' });
    if (m.type === 'saveImage') window.dispatchEvent(new MessageEvent('message', { data: { type: 'imageSaved', requestId: m.requestId, path: 'assets/' + m.name } }));
  },
});
