// Minimap DOM measurement tests for diagrams, structure marks, coloured text and track changes.
import { describe, expect, it, vi } from 'vitest';
import { measureDocument } from './measure';

describe('lens heading measurement', () => {
  it('uses plain current headings for the title and path, without changing strip text', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>Introduction</p><h1 style="padding-bottom: 4px; border-bottom: 1px solid #cccccc"><strong>Project</strong> <code>`setup`</code>'
      + '<span class="md-change-removed ProseMirror-widget">Old text</span></h1>'
      + '<h2>First<br>steps</h2><div class="md-change-deletion" data-kind="removed"><h1>Deleted title</h1></div>'
      + '<h3><a href="#link">Install</a></h3>';
    root.getBoundingClientRect = () => new DOMRect(100, 0, 500, 300);
    const children = [...root.children];
    for (const [i, child] of children.entries()) {
      const rect = () => new DOMRect(100, 40 * i, 500, 30);
      child.getBoundingClientRect = rect;
      for (const inner of child.querySelectorAll('*')) inner.getBoundingClientRect = rect;
    }
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { headings, title, leaves } = measureDocument(root);
      expect(title).toBe('Project setup');
      expect(headings).toEqual([
        { top: 40, parts: ['Project setup'] },
        { top: 80, parts: ['Project setup', 'First steps'] },
        { top: 160, parts: ['Project setup', 'First steps', 'Install'] },
      ]);
      expect(leaves[1]).toMatchObject({ text: 'Project `setup`Old text', heading: {
        text: 'Project setup', level: 1, padBottom: 5, divider: 'rgb(204, 204, 204)',
      } });
      expect(leaves.at(-1)?.heading).toEqual({ text: 'Install', level: 3, padBottom: 0, divider: undefined });
    } finally { canvas.mockRestore(); }
  });
});

describe('track changes measurement', () => {
  it('measures a modified block as a gutter tick with positioned word bands', () => {
    const root = document.createElement('div');
    root.innerHTML = '<blockquote><p class="md-change-block" data-kind="changed" style="line-height: 24px"><span class="md-change-inserted">new words</span>'
      + '<span class="md-change-removed-word"><span class="md-change-removed">old</span></span></p></blockquote>';
    const paragraph = root.querySelector('p')!;
    const added = root.querySelector('.md-change-inserted')!;
    const removed = root.querySelector('.md-change-removed')!;
    const rects = (...items: DOMRect[]): DOMRectList => Object.assign(items, { item: (i: number) => items[i] ?? null });
    root.getBoundingClientRect = () => new DOMRect(100, 0, 500, 300);
    paragraph.getBoundingClientRect = () => new DOMRect(124, 40, 440, 72);
    added.getClientRects = () => rects(new DOMRect(540, 44, 24, 16), new DOMRect(124, 68, 34, 16));
    removed.getClientRects = () => rects(new DOMRect(124, 92, 26, 16), new DOMRect(0, 0, 0, 0));
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      expect(measureDocument(root)).toMatchObject({
        changes: [
          // A block with both edits shares one gutter tick, red over green, and counts once.
          { kind: 'removed', top: 40, left: 24, width: 440, height: 72, block: 'gutter', part: { index: 0, count: 2 } },
          { kind: 'added', top: 40, left: 24, width: 440, height: 72, block: 'gutter', part: { index: 1, count: 2 }, uncounted: true },
          { kind: 'added', top: 40, left: 440, width: 24, height: 24, inline: 0, withinChangedBlock: true },
          { kind: 'added', top: 64, left: 24, width: 34, height: 24, inline: 0, withinChangedBlock: true },
          { kind: 'removed', top: 88, left: 24, width: 26, height: 24, inline: 1, withinChangedBlock: true },
        ],
        maxChangeHeight: 72,
      });
    } finally { canvas.mockRestore(); }
  });

  it('measures a removed block widget and decorates each whole block once', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p class="md-change-block" data-kind="added"><span class="md-change-inserted">new</span></p>'
      + '<div class="md-change-block md-change-deletion ProseMirror-widget" data-kind="removed"><p><span class="md-change-removed">old block</span></p></div>'
      + '<p class="md-change-block" data-kind="moved"><span class="md-change-inserted">moved</span></p>'
      + '<p class="md-change-block" data-kind="removed" hidden>hidden</p>';
    root.getBoundingClientRect = () => new DOMRect(100, 0, 500, 300);
    [...root.children].slice(0, -1).forEach((el, i) => {
      el.getBoundingClientRect = () => new DOMRect(100, i * 50, 500, i === 1 ? 36 : 24);
    });
    const inline = [...root.querySelectorAll('.md-change-inserted, .md-change-removed')]
      .map(el => vi.spyOn(el, 'getClientRects'));
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { changes, maxChangeHeight } = measureDocument(root);
      expect(changes.map(b => [b.kind, b.top, b.height, b.block])).toEqual([
        ['added', 0, 24, 'full'], ['removed', 50, 36, 'full'], ['moved', 100, 24, 'full'],
      ]);
      expect(maxChangeHeight).toBe(36);
      for (const rects of inline) expect(rects).not.toHaveBeenCalled();
    } finally { canvas.mockRestore(); }
  });
});

describe('diagram measurement', () => {
  it('reserves the measured block while lazy and finds the rendered SVG when it arrives', () => {
    const root = document.createElement('div');
    const block = document.createElement('div');
    const pre = document.createElement('pre');
    const surface = document.createElement('div');
    const artwork = document.createElement('div');
    block.className = 'md-mermaid-block';
    surface.className = 'md-preview-surface';
    artwork.className = 'md-preview-artwork';
    pre.dataset.lang = 'mermaid';
    pre.innerHTML = '<code><button class="ProseMirror-widget">Copy</button>'
      + '<span class="ProseMirror-widget">1\n2</span>flowchart LR\n  A--&gt;B</code>';
    const source = 'flowchart LR\n  A-->B';
    root.append(block);
    block.append(pre, surface);
    surface.append(artwork);
    root.getBoundingClientRect = () => new DOMRect(100, 0, 500, 500);
    block.getBoundingClientRect = () => new DOMRect(100, 50, 500, 40);
    surface.getBoundingClientRect = () => new DOMRect(100, 80, 500, 0);
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      expect(measureDocument(root).diagrams).toEqual([
        { top: 50, left: 0, width: 500, height: 40, kind: 'box', svg: null, source, label: 'A' },
      ]);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      artwork.append(svg);
      block.getBoundingClientRect = () => new DOMRect(100, 50, 500, 260);
      surface.getBoundingClientRect = () => new DOMRect(80, 80, 540, 200);
      expect(measureDocument(root).diagrams).toEqual([
        { top: 50, left: 0, width: 500, height: 260, kind: 'box', svg, source, label: 'A',
          surface: { top: 80, left: -20, width: 540, height: 200, kind: 'box' } },
      ]);
    } finally {
      canvas.mockRestore();
    }
  });
});

describe('coloured text measurement', () => {
  function fixture(markup: string, run: (host: HTMLElement, root: HTMLElement) => void) {
    const host = document.createElement('div');
    host.innerHTML = markup;
    const root = document.createElement('div');
    root.append(...host.querySelectorAll(':scope > pre, :scope > blockquote'));
    host.append(root);
    document.body.append(host);
    const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 10, 300, 20));
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try { run(host, root); }
    finally { bounds.mockRestore(); canvas.mockRestore(); host.remove(); }
  }

  it('reads lowlight spans once per class across code blocks and skips code widgets', () => {
    fixture('<style>.hljs-keyword { color: red } .hljs-title.function_ { color: blue } .hljs-string { color: green }</style>'
      + '<pre><code><button class="md-copy">Copy</button><span class="md-lines">1</span>'
      + '<span class="hljs-keyword">let</span> <span class="hljs-title function_">fn</span>=<span class="hljs-string">"x"</span></code></pre>'
      + '<pre><code><span class="hljs-keyword">let</span> b</code></pre><pre><code>plain</code></pre>', (_, root) => {
      const computed = vi.spyOn(globalThis, 'getComputedStyle');
      try {
        const [highlighted, repeated, plain] = measureDocument(root).leaves;
        expect(highlighted.text).toBe('let fn="x"');
        expect(highlighted.colours).toEqual([
          { start: 0, end: 3, style: { colour: 'rgb(255, 0, 0)' } },
          { start: 4, end: 6, style: { colour: 'rgb(0, 0, 255)' } },
          { start: 7, end: 10, style: { colour: 'rgb(0, 128, 0)' } },
        ]);
        expect(repeated.colours).toEqual(highlighted.colours?.slice(0, 1));
        expect(plain).toMatchObject({ text: 'plain', kind: 'code' });
        expect(plain.colours).toBeUndefined();
        const tokenReads = () => computed.mock.calls.filter(([el]) => el.matches('span[class*="hljs-"]'));
        expect(tokenReads()).toHaveLength(3);
        root.previousElementSibling?.append('.hljs-keyword { color: purple }');
        expect(measureDocument(root).leaves[0].colours?.[0].style).toEqual({ colour: 'rgb(128, 0, 128)' });
        expect(tokenReads()).toHaveLength(6);
      } finally { computed.mockRestore(); }
    });
  });

  it('colours only the alert label and omits the hidden alert syntax', () => {
    fixture('<blockquote class="md-alert md-alert-warning"><p><span class="md-alert-syntax">[!</span>'
      + '<span class="md-alert-label">WARNING</span><span class="md-alert-syntax">]</span> Read this</p><p>More</p></blockquote>', (_, root) => {
      const [title, body] = measureDocument(root).leaves;
      expect(title).toMatchObject({ text: 'WARNING Read this', kind: 'text', colours: [{ start: 0, end: 7, style: { kind: 'warning' } }] });
      expect(body).toMatchObject({ text: 'More', kind: 'text' });
      expect(body.colours).toBeUndefined();
    });
  });

  it('measures Properties controls outside the editor and only the header when collapsed', () => {
    fixture('<section class="md-props"><button class="md-props-head"><span class="md-props-label">Properties</span>'
      + '<span class="md-props-sum" hidden> · title</span></button><div class="md-props-body">'
      + '<div class="md-prow"><input data-part="key" value="title"><input data-part="value" value="Draft"></div>'
      + '<div class="md-prow"><input data-part="key" value="tags"><div data-part="value" class="md-ptags">'
      + '<span class="md-ptag"><span>note</span><button>×</button></span><input class="md-ptag-input" placeholder="Add tag"></div></div>'
      + '<div class="md-prow"><input data-part="key" value="published"><input type="checkbox" data-part="value" checked></div>'
      + '<div class="md-prow" hidden><input data-part="key" value="hidden"></div>'
      + '<button>+ Add property</button></div></section>', (host, root) => {
      const props = host.querySelector<HTMLElement>('.md-props');
      const body = props?.querySelector<HTMLElement>('.md-props-body');
      const summary = props?.querySelector<HTMLElement>('.md-props-sum');
      const value = body?.querySelector<HTMLInputElement>('[data-part="value"]');
      if (!props || !body || !summary || !value) throw new Error('Properties fixture is incomplete');
      value.value = 'Current';
      value.getBoundingClientRect = () => new DOMRect(210, 50, 180, 34);
      const expanded = measureDocument(root);
      expect(expanded.marks.map(m => m.kind)).toEqual(['props']);
      expect(expanded.leaves.map(l => [l.text, l.kind])).toEqual([
        ['Properties', 'text'], ['title', 'muted'], ['tags', 'muted'], ['note', 'text'], ['published', 'muted'], ['☑', 'text'], ['Current', 'text'],
      ]);
      expect(expanded.leaves.at(-1)).toMatchObject({ top: 50, left: 110 });
      expect(expanded.maxLeafHeight).toBe(34);

      body.hidden = true;
      summary.hidden = false;
      const collapsed = measureDocument(root);
      expect(collapsed.marks.map(m => m.kind)).toEqual(['props']);
      expect(collapsed.leaves.map(l => [l.text, l.kind])).toEqual([['Properties', 'text'], ['· title', 'muted']]);
      expect(collapsed.leaves[0].top).toBe(collapsed.leaves[1].top);

      props.hidden = true;
      expect(measureDocument(root)).toMatchObject({ leaves: [], marks: [] });
    });
  });
});

describe('structure marks', () => {
  it('finds callouts with their tone, quotes, tables, list and task markers, and fades done tasks', () => {
    const root = document.createElement('div');
    root.innerHTML = '<blockquote class="md-alert md-alert-tip"><p>a</p></blockquote><blockquote><p>q</p></blockquote>'
      + '<table><tr><th>h</th><th>i</th></tr><tr><td>c</td><td>d</td></tr></table>'
      + '<ol><li>one</li></ol><ul data-type="taskList"><li data-checked="true"><label></label><div><p>done</p></div></li></ul><hr>';
    document.body.append(root);
    const rect = new DOMRect(0, 0, 100, 10);
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(rect);
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const layout = measureDocument(root);
      expect(layout.marks.map(m => m.kind).sort()).toEqual(['callout', 'hr', 'list', 'list', 'number', 'quote', 'table', 'taskDone']);
      expect(layout.marks.find(m => m.kind === 'callout')?.tone).toBe('tip');
      expect(layout.marks.find(m => m.kind === 'table')).toMatchObject({ cols: [100], rows: [0], head: 10 });
      expect(layout.leaves.find(l => l.text === 'done')?.faded).toBe(true);
      expect(layout.leaves.find(l => l.text === 'q')?.kind).toBe('quote');
      expect(layout.leaves.find(l => l.text === 'a')?.kind).toBe('text');
      expect(layout.leaves.find(l => l.text === 'h')?.kind).toBe('table');
      expect(layout.leaves.find(l => l.text === 'c')?.kind).toBe('text');
    } finally {
      spy.mockRestore();
      canvas.mockRestore();
      root.remove();
    }
  });

  it('marks source blocks, previews, toggles, headings, TOCs, directives and empty cells', () => {
    const root = document.createElement('div');
    root.innerHTML = '<h2>A</h2><nav data-managed-toc><ul><li><p>Chapter</p></li></ul></nav>'
      + '<div class="md-details"><button class="md-details-chevron"></button><div class="md-details-summary">More</div></div>'
      + '<pre data-raw><code>[^1]: Footnote</code></pre><pre data-raw><code>$$x$$</code></pre>'
      + '<pre data-raw><code>&lt;div&gt;HTML&lt;/div&gt;</code></pre><pre data-raw><code>[a]: /a</code></pre>'
      + '<div class="md-preview-block"><div class="md-preview-surface"><p>Output</p></div></div>'
      + '<div class="md-directive"><span class="md-directive-title">Child page</span></div>'
      + '<table><tr><td><p><br></p></td></tr></table><hr>';
    const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 20));
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { marks, leaves } = measureDocument(root);
      expect(marks.map(m => m.kind).sort()).toEqual([
        'bullet', 'chevron', 'directive', 'empty', 'footnote', 'heading', 'hr', 'html', 'list', 'math', 'preview', 'raw', 'table', 'toc',
      ]);
      expect(leaves.map(l => l.text)).toContain('More');
      expect(leaves.map(l => l.text)).not.toContain('Output');
    } finally { bounds.mockRestore(); canvas.mockRestore(); }
  });
});
