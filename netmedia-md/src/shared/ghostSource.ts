// A revision fingerprint for the source projection shared by the host and the visual editor.
export function ghostSourceHash(source: string): number {
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
  return hash >>> 0;
}
