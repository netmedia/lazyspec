// Package a stable, alpha or beta VSIX and keep three installers, including the newest stable.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = import.meta.dirname;
const { publisher, name, version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const channel = process.argv[2] ?? 'stable';
if (!['stable', 'alpha', 'beta'].includes(channel) || process.argv.length > 3) {
  throw new Error('Usage: npm run package -- [stable|alpha|beta]');
}
const releaseDir = join(root, 'releases');
const preview = channel !== 'stable';
const filename = `${publisher}.${name}-${version}${preview ? `-${channel}` : ''}.vsix`;
mkdirSync(releaseDir, { recursive: true });
const releases = readdirSync(releaseDir, { withFileTypes: true }).flatMap((entry) => {
  const match = /^netmedia\.md-((\d+)\.(\d+)\.(\d+))(?:-(alpha|beta))?\.vsix$/.exec(entry.name);
  return entry.isFile() && match
    ? [{ name: entry.name, number: match[1], version: match.slice(2, 5).map(Number), stable: !match[5] }]
    : [];
});
if (releases.some(release => release.number === version && release.name !== filename)) {
  throw new Error(`Version ${version} already belongs to another release track. Bump the version before switching tracks.`);
}
const staging = mkdtempSync(join(releaseDir, '.package-'));
try {
  const temporary = join(staging, filename);
  const args = ['package', '--no-dependencies', '--allow-missing-repository', '--skip-license', '-o', temporary];
  if (preview) args.push('--pre-release');
  // vsce's own script through Node: on Windows `vsce` on the PATH is a .cmd shim that execFileSync can't start.
  execFileSync(process.execPath, [join(root, 'node_modules', '@vscode', 'vsce', 'vsce'), ...args], { cwd: root, stdio: 'inherit' });
  renameSync(temporary, join(releaseDir, filename));
} finally {
  rmSync(staging, { recursive: true, force: true });
}

releases.sort((a, b) => b.version[0] - a.version[0] || b.version[1] - a.version[1] || b.version[2] - a.version[2]);
const keep = new Set([filename]);
const previous = releases.filter(release => release.name !== filename);
if (preview) {
  const stable = previous.find(release => release.stable);
  if (stable) keep.add(stable.name);
}
for (const release of previous) {
  if (keep.size < 3) keep.add(release.name);
  else if (!keep.has(release.name)) rmSync(join(releaseDir, release.name), { force: true });
}
console.log(`Release: ${join(releaseDir, filename)}`);
