// The in-page path line: draws the breadcrumb from text nodes, click asks the host to copy, and it never posts an edit.
import { beforeEach, describe, it, expect, vi } from 'vitest';

const posted = vi.hoisted(() => [] as any[]);
vi.hoisted(() => { (globalThis as any).acquireVsCodeApi = () => ({ postMessage: (m: any) => posted.push(m) }); });

import { mountPathBar, showDocPath } from '../src/webview/pathBar';

const host = document.createElement('div');
document.body.append(host);
mountPathBar(host);
const bar = () => host.querySelector<HTMLButtonElement>('.md-pathbar')!;

describe('path bar', () => {
  beforeEach(() => { posted.length = 0; });

  it('is hidden until the host sends a path, then shows the segments', () => {
    expect(bar().hidden).toBe(true);
    showDocPath({ type: 'docPath', segments: ['openspec', 'changes', 'proposal.md'], copyable: true });
    expect(bar().hidden).toBe(false);
    expect(Array.from(bar().querySelectorAll('.md-pathbar-dir, .md-pathbar-name')).map((s) => s.textContent)).toEqual(['openspec', 'changes', 'proposal.md']);
    expect(bar().querySelectorAll('.md-pathbar-middle .md-pathbar-sep')).toHaveLength(1);
    expect(bar().querySelector('.md-pathbar-short')?.textContent).toBe('…›');
    expect(bar().title).toBe('openspec/changes/proposal.md');
    expect(bar().getAttribute('aria-label')).toBe('Copy path: openspec/changes/proposal.md');
  });

  it('renders document text as text, not markup', () => {
    showDocPath({ type: 'docPath', segments: ['<img src=x onerror=alert(1)>.md'], copyable: true });
    expect(bar().querySelector('img')).toBeNull();
    expect(bar().textContent).toContain('<img');
  });

  it('click posts copyPath only, never an edit', () => {
    showDocPath({ type: 'docPath', segments: ['a.md'], copyable: true });
    bar().click();
    expect(posted.map((m) => m.type)).toEqual(['copyPath']);
    expect(posted.some((m) => m.type === 'edit')).toBe(false);
  });

  it('hides for an untitled file and disables when there is no relative path', () => {
    showDocPath({ type: 'docPath', segments: [], copyable: false });
    expect(bar().hidden).toBe(true);
    showDocPath({ type: 'docPath', segments: ['x.md'], copyable: false });
    expect(bar().disabled).toBe(true);
  });
});
