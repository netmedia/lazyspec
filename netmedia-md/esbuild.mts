// Runtime bundles for the VS Code host, webview and lazy Mermaid renderer, plus the standalone development harness.
// The VSIX ships the runtime bundles and fonts.
import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import fontFiles from './src/webview/fontFiles.json' with { type: 'json' };

// Optional reading fonts: copied as files into dist/fonts/ and loaded by the webview only when a setting picks them.
mkdirSync('dist/fonts', { recursive: true });
for (const { pkg, faces } of Object.values(fontFiles)) for (const { file } of faces) copyFileSync(`node_modules/${pkg}/files/${file}`, `dist/fonts/${file}`);

const watch = process.argv.includes('--watch');
const common: esbuild.BuildOptions = { bundle: true, minify: !watch, sourcemap: watch ? 'inline' : false, logLevel: 'info' };

const configs: esbuild.BuildOptions[] = [
  { ...common, entryPoints: ['src/host/extension.ts'], outfile: 'dist/extension.js', platform: 'node', format: 'cjs', external: ['vscode'], target: 'node20' },
  { ...common, entryPoints: ['src/webview/main.ts'], outfile: 'dist/webview.js', platform: 'browser', format: 'iife', target: 'es2022', loader: { '.css': 'text', '.woff2': 'dataurl' } },
  { ...common, entryPoints: ['test/development/devHarness.ts'], outfile: 'dist/devHarness.js', platform: 'browser', format: 'iife', target: 'es2022' },
  {
    ...common, sourcemap: false,
    entryPoints: ['src/webview/preview/mermaidEntry.ts'],
    outfile: 'dist/mermaid.js', platform: 'browser', format: 'iife', target: 'es2022',
  },
];

if (watch) {
  for (const c of configs) await (await esbuild.context(c)).watch();
} else {
  await Promise.all(configs.map((c) => esbuild.build(c)));
}
