// Classifies Markdown hrefs for the editor, preview and host before any open action.
import { isUnsafeLocalPath } from './localPath';
import { isWeblensRepro } from './weblensLink';

export const MAX_LINK_LENGTH = 8192;
export const knownExternalSchemes = ['http', 'https', 'mailto', 'tel', 'weblens', 'vscode', 'vscode-insiders'];
const blockedSchemes = new Set(['javascript', 'data', 'vbscript', 'command']);
const schemePattern = /^([a-z][a-z0-9+.-]*):/i;
const controls = /[\u0000-\u001f\u007f]/;

export type LocalDestination = { kind: 'path' | 'file'; path: string; fragment?: string };

type Destination =
  | { kind: 'anchor' }
  | LocalDestination
  | { kind: 'external'; href: string; scheme: string; needsPermission: boolean };

export function isExecutablePath(path: string): boolean {
  return path.split('/').some(part => /\.(?:alias|app|appimage|applescript|appref-ms|bash|bat|bin|bundle|cmd|com|command|cpl|desktop|dll|dmg|exe|fish|hta|inetloc|inf|ins|iso|jar|jse|lnk|mpkg|msc|msi|msp|pkg|ps1|reg|run|scpt|scptd|scr|sh|tool|url|vb|vbe|vbs|webloc|workflow|wsf|wsh|zsh)$/i
    .test(part.replace(/[. ]+$/, '')));
}

export function linkDestination(value: unknown): Destination | undefined {
  if (typeof value !== 'string' || value.length > MAX_LINK_LENGTH || controls.test(value)) return;
  const href = value.trim().replace(/^<(.*)>$/, '$1');
  if (!href || href.startsWith('//')) return;
  if (href.startsWith('#')) return { kind: 'anchor' };

  const drivePath = /^[a-z]:[\/\\]/i.test(href);
  const scheme = drivePath ? undefined : schemePattern.exec(href)?.[1].toLowerCase();
  if (scheme && scheme !== 'file') {
    if (blockedSchemes.has(scheme) || href.includes('\\') || href.length === scheme.length + 1) return;
    const external = scheme + href.slice(scheme.length).replace(/ /g, '%20');
    if ((scheme === 'http' || scheme === 'https') && (!/^https?:\/\/[^/]/.test(external) || !URL.canParse(external))) return;
    if (scheme === 'weblens' && !isWeblensRepro(external)) return;
    return { kind: 'external', href: external, scheme, needsPermission: !knownExternalSchemes.includes(scheme) };
  }

  // Match a local file authority explicitly before decoding. URL parsing would normalize backslashes and dot segments.
  const path = scheme === 'file' ? /^file:(?:\/\/(?:localhost)?(?=\/))?(\/[^?#]*)/i.exec(href)?.[1] : href.split(/[?#]/, 1)[0];
  if (!path) return;
  try {
    const decoded = decodeURIComponent(drivePath ? '/' + path.replace(/\\/g, '/') : path);
    if (controls.test(decoded) || isUnsafeLocalPath(decoded)) return;
    // Other colons can select Windows alternate data streams.
    if (decoded.replace(/^\/[a-z]:(?=\/)/i, '').includes(':')) return;
    const hash = href.indexOf('#');
    const fragment = hash < 0 ? '' : href.slice(hash + 1);
    return { kind: scheme === 'file' ? 'file' : 'path', path: decoded, ...(fragment ? { fragment } : {}) };
  } catch {
    return;
  }
}
