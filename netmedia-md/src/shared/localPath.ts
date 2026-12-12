// Owns: pure check for markdown link paths that must never reach the filesystem (backslashes, network paths).

/** True when a decoded link path has a backslash or starts with "//": on Windows these become folder steps or UNC network paths. */
export function isUnsafeLocalPath(p: string): boolean {
  return p.includes('\\') || p.startsWith('//');
}
