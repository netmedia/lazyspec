// Fenced code block with lowlight highlighting; the fence is always longer than any backtick run inside the code.
// Languages: lowlight's `common` set plus PowerShell, Dockerfile, nginx, our own small Bicep grammar, and Razor shown as HTML.
import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { CodeBlock as BaseCodeBlock } from '@tiptap/extension-code-block';
import { syntaxHighlighting } from '../highlighting';
import { common, createLowlight } from 'lowlight';
import type { HLJSApi, Language } from 'highlight.js';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import nginx from 'highlight.js/lib/languages/nginx';
import powershell from 'highlight.js/lib/languages/powershell';

/** Azure Bicep: no highlight.js grammar exists, so a small one here (keywords, decorators, '…' strings with ${} interpolation). */
function bicep(hljs: HLJSApi): Language {
  return {
    name: 'Bicep',
    keywords: {
      keyword: 'param var resource module output targetScope existing import using metadata type func if for in assert extension with as',
      literal: 'true false null',
      type: 'string int bool object array',
      built_in: 'resourceGroup subscription tenant managementGroup deployment environment concat format uniqueString guid length contains empty union first last split replace toLower toUpper trim substring base64 json reference resourceId listKeys loadTextContent loadJsonContent loadFileAsBase64',
    },
    contains: [
      hljs.C_LINE_COMMENT_MODE,
      hljs.C_BLOCK_COMMENT_MODE,
      { scope: 'meta', begin: /@[A-Za-z_]\w*/ },
      { scope: 'string', begin: "'''", end: "'''" },
      { scope: 'string', begin: "'", end: "'", contains: [hljs.BACKSLASH_ESCAPE, { scope: 'subst', begin: /\$\{/, end: /\}/ }] },
      hljs.NUMBER_MODE,
    ],
  };
}

export const lowlight = createLowlight(common);
lowlight.register({ powershell, dockerfile, nginx, bicep });
lowlight.registerAlias({ powershell: ['ps1', 'pwsh', 'ps'], dockerfile: ['docker', 'containerfile'], nginx: ['nginxconf'], bicep: ['bicepparam'], xml: ['cshtml', 'razor'] });

const NAMES: Record<string, string> = {
  bash: 'Bash', sh: 'Bash', zsh: 'Zsh', shell: 'Shell', console: 'Shell', fish: 'Fish', powershell: 'PowerShell', ps1: 'PowerShell', pwsh: 'PowerShell', ps: 'PowerShell',
  csharp: 'C#', cs: 'C#', 'c#': 'C#', fsharp: 'F#', vbnet: 'VB.NET', cshtml: 'Razor', razor: 'Razor', c: 'C', cpp: 'C++', 'c++': 'C++', objectivec: 'Objective-C',
  javascript: 'JavaScript', js: 'JavaScript', jsx: 'JSX', typescript: 'TypeScript', ts: 'TypeScript', tsx: 'TSX', json: 'JSON', jsonc: 'JSON',
  html: 'HTML', xml: 'XML', svg: 'SVG', css: 'CSS', scss: 'SCSS', less: 'Less', php: 'PHP', python: 'Python', py: 'Python', ruby: 'Ruby', rb: 'Ruby',
  go: 'Go', rust: 'Rust', rs: 'Rust', java: 'Java', kotlin: 'Kotlin', kt: 'Kotlin', swift: 'Swift', lua: 'Lua', perl: 'Perl', r: 'R',
  sql: 'SQL', graphql: 'GraphQL', yaml: 'YAML', yml: 'YAML', toml: 'TOML', ini: 'INI', markdown: 'Markdown', md: 'Markdown', diff: 'Diff',
  dockerfile: 'Dockerfile', docker: 'Dockerfile', containerfile: 'Containerfile', nginx: 'nginx', bicep: 'Bicep', bicepparam: 'Bicep', makefile: 'Makefile',
  plaintext: 'Text', text: 'Text', txt: 'Text', mermaid: 'Mermaid',
};
/** Readable name for a fence's info string: `csharp` → C#, `sh` → Bash; anything unknown is shown as written. */
export const languageLabel = (lang: string) => NAMES[lang.trim().toLowerCase()] ?? lang.trim();

/** Attach the language label only to the live editor DOM. HTML serialization still uses the schema. */
export function codeBlockView(node: PMNode, view: EditorView): NodeView {
  const rendered = DOMSerializer.renderSpec(view.dom.ownerDocument, node.type.spec.toDOM!(node));
  if (node.attrs.language) rendered.dom.dataset.lang = languageLabel(String(node.attrs.language));
  return rendered;
}

/** Code fence long enough to contain any backtick run inside the code. */
export const CodeBlock = BaseCodeBlock.extend({
  addKeyboardShortcuts() {
    const shortcuts = { ...this.parent?.() };
    delete shortcuts['Mod-Alt-c']; // VS Code handles Copy as rich text.
    return shortcuts;
  },
  addProseMirrorPlugins() { return [...(this.parent?.() ?? []), syntaxHighlighting(lowlight)]; },
  renderMarkdown(node) {
    const code = (node.content ?? []).map(n => n.text ?? '').join('');
    const run = Math.max(2, ...(code.match(/^[ \t]*`+/gm) ?? []).map((r: string) => r.trim().length));
    const fence = '`'.repeat(run + 1);
    return `${fence}${node.attrs?.language ?? ''}\n${code}${code && !code.endsWith('\n') ? '\n' : ''}${fence}`;
  },
});
