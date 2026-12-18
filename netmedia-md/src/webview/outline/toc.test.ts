// Regression tests for managed TOC round-tripping, refresh, undo, and source hydration.
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { composeBody, parse, sourceMap } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { AutoToc, runToc } from './toc';

const open = '<!-- netmedia.md:toc -->';
const close = '<!-- /netmedia.md:toc -->';
const original = `# Alpha

${open}

- [Alpha](#alpha)

${close}

## Subheading

*  Untouched   words
`;

function editorFor(markdown: string): Editor {
  return new Editor({ extensions: [...extensions(), AutoToc], content: parse(markdown) });
}

describe('managed table of contents', () => {
  it('updates links and nested headings in one undo step and preserves unrelated source', () => {
    const editor = editorFor(original);
    try {
      const map = sourceMap(original, editor.state.doc);
      editor.view.dispatch(editor.state.tr.insertText('New', 1, 6));
      const saved = composeBody(editor.state.doc, map).text;
      expect(saved).toContain('- [New](#new)\n  - [Subheading](#subheading)');
      expect(saved).toContain('*  Untouched   words');
      expect(parse(saved).content?.[1]?.type).toBe('managedToc');
      expect(editor.commands.undo()).toBe(true);
      expect(composeBody(editor.state.doc, map).text).toBe(original);
      expect(editor.commands.redo()).toBe(true);
      expect(composeBody(editor.state.doc, map).text).toBe(saved);
    } finally { editor.destroy(); }
  });

  it('keeps stale indices on load, leaves ordinary lists alone and recovers after zero headings', () => {
    const editor = editorFor('# Start');
    try {
      editor.commands.setContent(parse(original + '\n- [Manual](#manual)\n'), { emitUpdate: false });
      expect(composeBody(editor.state.doc).text).not.toContain('[Subheading]');
      const headings: number[] = [];
      editor.state.doc.forEach((node, pos) => { if (node.type.name === 'heading') headings.push(pos); });
      const tr = editor.state.tr;
      for (const pos of headings) tr.setNodeMarkup(pos, editor.schema.nodes.paragraph);
      editor.view.dispatch(tr);
      expect(composeBody(editor.state.doc).text).toContain(`${open}\n\n${close}`);
      editor.view.dispatch(editor.state.tr.setNodeMarkup(0, editor.schema.nodes.heading, { level: 1 }));
      const saved = composeBody(editor.state.doc).text;
      expect(saved).toContain('[Alpha](#alpha)');
      expect(saved).toContain('[Manual](#manual)');
    } finally { editor.destroy(); }
  });

  it('adopts an older TOC on explicit refresh and keeps duplicate slugs distinct', () => {
    const editor = editorFor('# Same\n\n- [Same](#same)\n\n### Same\n\n## Last\n');
    try {
      const list = editor.state.doc.child(1);
      const at = editor.state.doc.firstChild!.nodeSize + list.nodeSize - 3;
      runToc(editor, at);
      const saved = composeBody(editor.state.doc).text;
      expect(saved).toContain(`${open}\n\n- [Same](#same)\n  - [Same](#same-1)\n  - [Last](#last)`);
      expect(parse(saved).content?.[1]?.type).toBe('managedToc');
    } finally { editor.destroy(); }
  });

  it('leaves damaged boundaries and markers in code as ordinary source', () => {
    const files = [`${open}\n\nKeep this paragraph.\n\n${close}\n`, `${open}\n\n- [Keep](#keep)\n`,
      `\`\`\`text\n${open}\n\n- [Keep](#keep)\n\n${close}\n\`\`\`\n`];
    for (const md of files) {
      const editor = editorFor(md);
      try {
        expect(editor.state.doc.firstChild?.type.name).not.toBe('managedToc');
        expect(composeBody(editor.state.doc, sourceMap(md, editor.state.doc)).text).toBe(md);
      } finally { editor.destroy(); }
    }
  });
});

it('patches just the renamed row in each canonical TOC and handles a new slug collision', () => {
  const stale = `${open}\n\n- [Stale](#old)\n\n${close}`;
  const editor = editorFor(`${stale}\n\n# First\n\n## Last\n\n${stale}\n\nTrailing text.\n`);
  try {
    const rename = (name: string) => {
      let heading = 0;
      editor.state.doc.forEach((node, pos) => { if (node.type.name === 'heading' && node.attrs.level === 1) heading = pos; });
      const node = editor.state.doc.nodeAt(heading)!;
      editor.view.dispatch(editor.state.tr.insertText(name, heading + 1, heading + node.nodeSize - 1));
    };
    const rows = () => {
      const groups: { first: string; nested: typeof editor.state.doc }[] = [];
      editor.state.doc.forEach(node => {
        if (node.type.name !== 'managedToc') return;
        const top = node.firstChild!.firstChild!;
        groups.push({ first: top.firstChild!.textContent, nested: top.lastChild! });
      });
      return groups;
    };
    rename('A');
    const canonical = rows();
    expect(canonical.map(g => [g.first, g.nested.textContent])).toEqual([['A', 'Last'], ['A', 'Last']]);
    rename('Ab');
    const patched = rows();
    for (let i = 0; i < patched.length; i++) {
      expect(patched[i].first).toBe('Ab');
      expect(patched[i].nested).toBe(canonical[i].nested);
    }
    expect(composeBody(editor.state.doc).text.match(/\[Ab\]\(#ab\)/g)).toHaveLength(2);
    rename('Last');
    expect(composeBody(editor.state.doc).text.match(/\[Last\]\(#last-1\)/g)).toHaveLength(2);
  } finally { editor.destroy(); }
});
