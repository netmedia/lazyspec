// Board 2 screenshot journey using the approved retry-policy scenario.
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { HostMessage } from '../../src/protocol.ts';
import { runCompareTooltipJourney } from './compareTooltipJourney.mts';

const fm = (status: string, rev: boolean) =>'---\ntitle: Retry policy\nstatus: '+status+'\n'+(rev?'reviewers: [ana, marko]\n':'')+'---\n\n';
const base = fm('draft',false)+`# Retry policy

Failed jobs are retried every 5 minutes until they succeed.

## Limits

| Setting | Value |
|---|---|
| Max retries | 5 |
| Timeout | 30 s |

\`\`\`ts
const max = 5;
const delay = 300;
retry(job, max, delay);
\`\`\`

1. Collect failures
2. Notify owner
3. Open ticket
4. Close ticket

See the [runbook](https://old.example.com/runbook) for details.

![diagram](img/old.png)

## Rollout

Roll out to 10% of tenants first, then everyone.

Final note that will be removed.
`;
const cur = fm('review',true)+`# Retry policy

Failed jobs are retried with exponential backoff, capped at 30 minutes, until they succeed.

A new paragraph explains how jitter spreads the retries.

## Limits and timeouts

| Setting | Value |
|---|---|
| Max retries | 8 |
| Timeout | 30 s |
| Jitter | 10% |

\`\`\`ts
const max = 8;
const delay = 60;
const cap = 1800;
retry(job, max, delay, cap);
\`\`\`

1. Collect failures
2. Open ticket
3. Close ticket
4. Notify owner

See the [runbook](https://new.example.com/runbook) for details.

![diagram](img/new.png)
`;
const send = (page: Page, data: HostMessage) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);

export async function runBoardScenario(page: Page, url: string, snapshot: (page: Page, name: string) => Promise<void>) {
  const authors = {
    added: [{ line: 3, commit: 'a1b2c3d123456789012345678901234567890123', author: 'Ana', date: '2026-11-01', summary: 'Retry policy' },
      { line: 6, commit: null, author: 'You', date: '', summary: '' }],
    removed: [{ line: 3, commit: 'a1b2c3d123456789012345678901234567890123', author: 'Ana', date: '2026-11-01', summary: 'Retry policy' }],
  };
  await page.setViewportSize({ width: 1400, height: 1400 });
  for (const theme of ['light', 'dark']) {
    await page.goto(url + '?compare&clean&autoJump=false&theme=' + theme);
    await page.getByRole('status').getByText(/changes$/).waitFor();
    await send(page, {
      type: 'compareDocument', original: base, modified: cur, originalBase: '', modifiedBase: '',
      syncScroll: true, autoJump: false, canOpenDocument: true, originalLabel: 'HEAD · a1b2c3d · 5 days ago · read-only',
      modifiedLabel: 'Your file · working tree', authors,
    });
    await page.getByText('HEAD · a1b2c3d · 5 days ago · read-only', { exact: true }).waitFor();
    await page.locator('.md-compare-glyph').first().waitFor();
    assert.ok(await page.locator('.md-compare-moved-element').count() >= 2);
    assert.ok(await page.locator('.md-compare-gap').count() > 0);
    assert.equal(await page.locator('.md-compare-lane').count(), 2);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForFunction(() => {
      const panes = [...document.querySelectorAll('.md-compare-scroll')];
      const heights = (pane: Element) => Array.from(pane.children, row => row.getBoundingClientRect().height);
      return panes.length === 2 && JSON.stringify(heights(panes[0])) === JSON.stringify(heights(panes[1]));
    });
    await page.locator('.md-compare-marker').first().click();
    const card = page.getByRole('region', { name: 'Current change' });
    await card.waitFor();
    await card.getByRole('button', { name: 'Open commit' }).waitFor();
    assert.equal(await card.getByRole('button', { name: 'Restore' }).count(), 0);
    await snapshot(page, theme === 'light' ? 'compare-board2' : 'compare-board2-dark');
    await card.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'In document', exact: true }).click();
    assert.match(await page.locator('#log').textContent() ?? '', /"type":"compareOpenDocument"/);
  }
  await page.goto(url + '?clean&edit&theme=light');
  await page.locator('.ProseMirror').waitFor();
  await send(page, { type: 'update', markdown: cur, version: 5 });
  await send(page, { type: 'changesState', enabled: true });
  await send(page, { type: 'changesBase', source: 'head', label: 'HEAD', text: base, sources: [], authors });
  const viewSwitch = page.getByRole('group', { name: 'Git changes view' });
  await viewSwitch.waitFor();
  assert.equal(await viewSwitch.getByRole('button', { name: 'In document' }).getAttribute('aria-pressed'), 'true');
  await viewSwitch.getByRole('button', { name: 'Side by side' }).click();
  assert.match(await page.locator('#log').textContent() ?? '', /"type":"changesSwitchCompare"/);
  await send(page, { type: 'changesBase', source: 'save', label: 'Last save', text: base, sources: [] });
  await viewSwitch.waitFor({ state: 'hidden' });
  await runCompareTooltipJourney(page, url);
  await page.setViewportSize({ width: 900, height: 820 });
}
