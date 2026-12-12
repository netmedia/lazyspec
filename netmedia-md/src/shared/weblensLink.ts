// Weblens reproduction URL validation, matching the desktop app's supported fields.
const reproPrefix = 'weblens://repro?';
const allowedKeys = new Set(['run', 'finding', 'engine', 'device', 'vm', 'fix']);
const engines = new Set(['chrome', 'safari', 'ios', 'android']);

export function isWeblensRepro(href: unknown): href is string {
  if (typeof href !== 'string' || href.length > 2048 || !href.startsWith(reproPrefix)
    || /[^\x21-\x7e]|#/.test(href)) return false;

  const params = new Map<string, string>();
  for (const item of href.slice(reproPrefix.length).split('&')) {
    const equals = item.indexOf('=');
    if (equals < 1) return false;
    const key = item.slice(0, equals);
    if (!allowedKeys.has(key) || params.has(key)) return false;
    let value: string;
    try {
      value = decodeURIComponent(item.slice(equals + 1));
    } catch {
      return false;
    }
    if (!value || value !== value.trim()) return false;
    params.set(key, value);
  }

  const engine = params.get('engine') ?? '';
  if (!engines.has(engine)
    || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(params.get('run') ?? '')
    || !/^f-[0-9a-f]{20}$/.test(params.get('finding') ?? '')) return false;

  const mobile = engine === 'ios' || engine === 'android';
  const device = params.get('device');
  const vm = params.get('vm');
  // The Weblens app owns the live report, device and VM catalogs.
  if (device !== undefined && (!mobile || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()-]*$/u.test(device))) return false;
  if (vm !== undefined && (mobile || !/^[A-Za-z0-9](?:[A-Za-z0-9 -]{0,22}[A-Za-z0-9])?$/.test(vm))) return false;
  return !params.has('fix') || params.get('fix') === '1' || params.get('fix') === '0';
}

