// Build the same webview controls as a mountable browser module. Only our webview modules receive
// scoped browser bindings. ProseMirror and other dependencies continue to use their native DOM.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { build, type Plugin } from 'esbuild';

const webview = resolve('src/webview');
const browserBindings: Plugin = {
  name: 'embedded-webview-bindings',
  setup(plugin) {
    plugin.onResolve({ filter: /^md:host$/ }, () => ({ path: 'host', namespace: 'md-embed' }));
    plugin.onLoad({ filter: /.*/, namespace: 'md-embed' }, () => ({
      contents: 'export const { document, window, acquireVsCodeApi, resolveImage, scheduledTime: setTimeout, scheduledFrame: requestAnimationFrame } = __mdScope;',
      loader: 'js',
    }));
    plugin.onLoad({ filter: /\.ts$/ }, async ({ path }) => {
      if (relative(webview, path).startsWith('..')) return;
      const source = await readFile(path, 'utf8');
      if (path === join(webview, 'embeddedHost.ts') || path === join(webview, 'embeddedStyles.ts')) return;
      return {
        contents: "import { document, window, acquireVsCodeApi, setTimeout, requestAnimationFrame } from 'md:host';\n" + source,
        resolveDir: dirname(path),
        loader: 'ts',
      };
    });
  },
};
const { outputFiles } = await build({
  entryPoints: [join(webview, 'embeddedEntry.ts')], format: 'iife', globalName: '__mdEditor', bundle: true, minify: true,
  write: false, target: 'es2022', loader: { '.css': 'text', '.woff2': 'dataurl' },
  plugins: [browserBindings],
});
const compiled = outputFiles[0]?.text;
if (!compiled) throw new Error('No embedded editor bundle generated.');

// The link box alone, for pages that link without the editor: an ES module exporting openLinkPrompt.
await build({
  entryPoints: [join(webview, 'linkPromptEntry.ts')], outfile: 'dist/linkPrompt.js', format: 'esm', bundle: true, minify: true,
  target: 'es2022', loader: { '.css': 'text' },
});

const wrapper = await build({
  stdin: { contents: "export { createEmbeddedScope } from './src/webview/embeddedHost';", resolveDir: resolve('.') },
  format: 'iife', globalName: '__mdHost', bundle: true, minify: true, write: false, target: 'es2022',
});
const host = wrapper.outputFiles[0]?.text;
if (!host) throw new Error('No embedded editor host generated.');
await mkdir('dist', { recursive: true });
await writeFile('dist/embedded.js', host + '\n' + 'export function mount(root, options) {\n'
  + 'const __mdScope = __mdHost.createEmbeddedScope(root, options);\n'
  + 'try {\n' + compiled + '\n} catch (error) { __mdScope.destroy(); throw error; }\n'
  + 'return { renderDiagrams: __mdEditor.renderDiagrams, receive: __mdScope.receive, flush: () => __mdScope.window.dispatchEvent(new Event("md-drive-flush")),'
  + ' destroy: () => { root.querySelector(".tiptap")?.editor?.destroy(); __mdScope.destroy(); } };\n}\n');
