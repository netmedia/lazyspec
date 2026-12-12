// Runs the source or an exact packaged release in an isolated desktop VS Code profile.
import { downloadAndUnzipVSCode, resolveCliPathFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '../..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'netmedia-md-it-')));
const version = process.env.MD_VSCODE_VERSION;
const archive = process.env.MD_VSIX;
let compiled: string | undefined;

try {
  if (process.env.npm_lifecycle_event === 'test:release' && !archive) throw new Error('Set MD_VSIX to the release file to test');
  const exe = process.env.VSCODE_EXE ?? (version || process.platform !== 'darwin'
    ? await downloadAndUnzipVSCode(version ?? 'stable')
    : '/Applications/Visual Studio Code.app/Contents/MacOS/Code');
  const profile = [`--user-data-dir=${path.join(tmp, 'user')}`, `--extensions-dir=${path.join(tmp, 'ext')}`];
  const user = path.join(tmp, 'user', 'User');
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'settings.json'), JSON.stringify({
    'workbench.startupEditor': 'none',
    'telemetry.telemetryLevel': 'off',
    'git.path': process.env.MD_TEST_GIT ?? (process.platform === 'darwin' ? '/usr/bin/git' : undefined),
    'git.openRepositoryInParentFolders': 'always', // The suite creates its Git fixture outside the open workspace.
  }));
  let extensionPath = root;
  if (archive) {
    const args = [...profile, '--install-extension', path.resolve(archive)];
    console.log(`Testing ${path.basename(archive)} on ${process.platform}/${process.arch}`);
    if (process.platform === 'win32') {
      // Run the same cli.js as code.cmd without passing paths through a shell.
      const cliScript = path.join(path.dirname(exe), 'resources/app/out/cli.js');
      execFileSync(exe, [cliScript, ...args], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'inherit' });
    } else {
      execFileSync(resolveCliPathFromVSCodeExecutablePath(exe), args, { stdio: 'inherit' });
    }
    const extDir = path.join(tmp, 'ext');
    const installed = fs.readdirSync(extDir, { withFileTypes: true }).filter(entry => entry.isDirectory() && /^netmedia\.md-/.test(entry.name));
    if (installed.length !== 1) throw new Error('Expected one installed netmedia.md release');
    extensionPath = path.join(extDir, installed[0].name);
    // The bundle has no runtime dependencies. This link provides Mocha to the test entry point.
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(extensionPath, 'node_modules'), 'junction');
  }
  // Optional real Claude Code profile, without installing into the user's VS Code.
  const claude = process.env.MD_TEST_CLAUDE_EXTENSION;
  const developmentPaths = [extensionPath];
  if (claude) {
    const copy = path.join(tmp, 'claude-code');
    fs.cpSync(path.resolve(claude), copy, { recursive: true });
    developmentPaths.push(copy);
  }
  const source = path.join(root, 'test/integration');
  // VS Code binds require('vscode') to the calling extension by its file path.
  compiled = fs.mkdtempSync(path.join(archive ? extensionPath : path.join(root, 'test'), '.compiled-'));
  const filter = process.env.MD_TEST_FILTER;
  const files = fs.readdirSync(source).filter(name => name.endsWith('.cts'));
  if (filter && !files.some(name => name.endsWith('.test.cts') && name.includes(filter))) {
    throw new Error('No integration tests match ' + filter);
  }
  await build({
    entryPoints: files.filter(name => !filter || !name.endsWith('.test.cts') || name.includes(filter)).map(name => path.join(source, name)),
    outbase: path.join(root, 'test'),
    outdir: compiled,
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    format: 'cjs',
  });
  const fixtures = path.join(compiled, 'fixtures');
  fs.cpSync(path.join(root, 'test/fixtures'), fixtures, { recursive: true });
  await runTests({
    vscodeExecutablePath: exe,
    extensionDevelopmentPath: developmentPaths,
    extensionTestsPath: path.join(compiled, 'integration/suite.cjs'),
    extensionTestsEnv: { MD_TEST_WISHLIST_ROOT: path.join(tmp, '.wishlist') },
    launchArgs: [fixtures, '--disable-extensions', ...profile, '--disable-workspace-trust'],
  });
} catch (e) {
  console.error('Integration tests failed', e);
  process.exitCode = 1;
} finally {
  if (compiled) fs.rmSync(compiled, { recursive: true, force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
}
