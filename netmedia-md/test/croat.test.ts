// @vitest-environment node
// Croatian proofreading client (host/croat.ts) against a fake croat (test/fakeCroat.mts): framing, UTF-16 offsets,
// validation of untrusted answers, timeout, cancel, crash, and that user text never reaches argv.
import { spawn as nodeSpawn } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CroatCancelled, CroatClient, CroatError, FrameReader, croatOffered, expandHome, frame, validateBatch, validateResult } from '../src/host/croat';

const fake = join(__dirname, 'fakeCroat.mts');
const calls: { cmd: string; args: string[]; opts: unknown }[] = [];
const spawnWith = (...extra: string[]) => ((_cmd: string, args: string[], opts: any) => { calls.push({ cmd: _cmd, args, opts }); return nodeSpawn(process.execPath, [fake, ...args, ...extra], opts); }) as typeof nodeSpawn;
const spawnFake = spawnWith();

const clients: CroatClient[] = [];
const make = (timeoutMs?: number, spawn = spawnFake) => { const c = new CroatClient({ path: '/fake/croat', timeoutMs, spawn }); clients.push(c); return c; };
afterEach(() => { for (const c of clients.splice(0)) c.dispose(); calls.length = 0; });

describe('framing', () => {
  it('reads frames split across chunks, several per chunk, and multi-byte bodies', () => {
    const a = frame({ a: 'čćžšđ' }), b = frame({ b: 2 });
    const r = new FrameReader();
    const all = Buffer.concat([a, b]);
    expect(r.push(all.subarray(0, 7))).toEqual([]);
    expect(r.push(all.subarray(7, a.length + 5))).toEqual([{ a: 'čćžšđ' }]);
    expect(r.push(all.subarray(a.length + 5))).toEqual([{ b: 2 }]);
  });
  it('expands ~ only as a leading home', () => {
    expect(expandHome('~/.local/bin/croat', '/h')).toBe('/h/.local/bin/croat');
    expect(expandHome('/a/~/b', '/h')).toBe('/a/~/b');
  });
});

describe('validateResult', () => {
  const text = 'Ja sam tačno došao.';
  it('keeps matching edits sorted and drops overlapping, out-of-range, mismatching and no-op ones', () => {
    const r = validateResult({
      edits: [
        { start: 7, end: 12, original: 'tačno', replacement: 'točno', kind: 'variant' },
        { start: 0, end: 2, original: 'Ja', replacement: 'Ja', kind: 'noop' },
        { start: 9, end: 11, original: 'xx', replacement: 'y', kind: 'mismatch' },
        { start: 7, end: 9, original: 'ta', replacement: 'to', kind: 'overlap' },
        { start: 18, end: 99, original: '.', replacement: '!', kind: 'range' },
        { start: 'a', end: 1 },
      ],
      variants: [{ word: 'hleb', kind: 'serbian', suggestion: 'kruh' }, { word: 3 }],
    }, text);
    expect(r.edits.map((e) => e.kind)).toEqual(['variant']);
    expect(r.variants).toEqual([{ word: 'hleb', kind: 'serbian', suggestion: 'kruh' }]);
  });
  it('survives garbage', () => expect(validateResult(null, text)).toEqual({ edits: [], variants: [] }));
  it('keeps croat\'s edit id, and variant offsets only when they point at the word', () => {
    const r = validateResult({
      edits: [{ start: 7, end: 12, original: 'tačno', replacement: 'točno', kind: 'serbian', id: 'e1' }],
      variants: [{ word: 'tačno', kind: 'serbian', start: 7, end: 12 }, { word: 'sam', kind: 'x', start: 0, end: 3 }],
    }, text);
    expect(r.edits[0].id).toBe('e1');
    expect(r.variants).toEqual([{ word: 'tačno', kind: 'serbian', start: 7, end: 12 }, { word: 'sam', kind: 'x' }]);
  });
});

describe('validateBatch', () => {
  it('matches results to items by id, validates each against its own text, drops unknown and repeated ids', () => {
    const items = [{ id: 'a', text: 'Nemogu.' }, { id: 'b', text: 'tačno' }];
    const r = validateBatch({ results: [
      { id: 'b', edits: [{ start: 0, end: 5, original: 'tačno', replacement: 'točno', kind: 'k' }] },
      { id: 'a', edits: [{ start: 0, end: 5, original: 'tačno', replacement: 'točno', kind: 'k' }] }, // not a's text
      { id: 'b', edits: [] }, { id: 'zzz', edits: [] }, null,
    ] }, items);
    expect(r.map((x) => [x.id, x.result.edits.length])).toEqual([['b', 1], ['a', 0]]);
    expect(validateBatch(null, items)).toEqual([]);
  });
});

describe('CroatClient', () => {
  it('spawns once, lazily, with fixed argv and no shell; text only goes over stdin', async () => {
    const c = make();
    expect(calls).toHaveLength(0);
    const text = 'Nemogu doći.';
    await c.check(text);
    await c.check('Opet nemogu');
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(['serve', '--stdio']);
    expect((calls[0].opts as any).shell).toBe(false);
    expect(JSON.stringify(calls)).not.toContain('Nemogu');
  });

  it('returns edits with UTF-16 offsets (emoji counts as two units)', async () => {
    const text = '😀 Nemogu doći, tačno.';
    const r = await make().check(text);
    expect(r.edits.map((e) => [e.original, e.replacement, e.kind])).toEqual([['Nemogu', 'Ne mogu', 'spajanje'], ['tačno', 'točno', 'variant']]);
    for (const e of r.edits) expect(text.slice(e.start, e.end)).toBe(e.original);
  });

  it('reports variants and drops edits that do not match the text', async () => {
    const r = await make().check('hleb BADEDIT');
    expect(r.variants).toEqual([{ word: 'hleb', kind: 'serbian', suggestion: 'kruh', start: 0, end: 4 }]);
    expect(r.edits).toEqual([]);
  });

  it('maps a JSON-RPC error to a generic CroatError that never quotes the answer', async () => {
    const err = await make().check('ERR').catch((e) => e);
    expect(err).toBeInstanceOf(CroatError);
    expect(err.message).not.toContain('boom');
  });

  it('times out, kills the stuck process and serves the next request from a fresh one', async () => {
    const c = make(150);
    await expect(c.check('HANG')).rejects.toThrow(/in time/);
    expect((await c.check('Nemogu')).edits).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it('cancels through an AbortSignal; a late answer is ignored and the process stays usable', async () => {
    const c = make();
    const ctl = new AbortController();
    const p = c.check('SLOW Nemogu', ctl.signal);
    setTimeout(() => ctl.abort(), 20);
    await expect(p).rejects.toBeInstanceOf(CroatCancelled);
    await expect(c.check('x', AbortSignal.abort())).rejects.toBeInstanceOf(CroatCancelled);
    expect((await c.check('Nemogu')).edits).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  it('fails pending requests when croat crashes, then recovers', async () => {
    const c = make();
    await expect(c.check('CRASH')).rejects.toBeInstanceOf(CroatError);
    expect((await c.check('Nemogu')).edits).toHaveLength(1);
  });

  it('refuses text over the size cap before spawning', async () => {
    const c = make();
    await expect(c.check('č'.repeat(20000))).rejects.toThrow(/too long/);
    expect(calls).toHaveLength(0);
  });

  it('a missing binary is a CroatError, not a crash', async () => {
    const c = new CroatClient({ path: '/nonexistent/croat' });
    clients.push(c);
    await expect(c.check('Nemogu')).rejects.toBeInstanceOf(CroatError);
  });

  it('dispose stops the process and fails pending requests', async () => {
    const c = make();
    const p = c.check('HANG');
    await new Promise((r) => setTimeout(r, 50));
    c.dispose();
    await expect(p).rejects.toBeInstanceOf(CroatError);
  });
});

describe('CroatClient.checkBatch (live mode)', () => {
  const items = [{ id: 'p1', text: 'Nemogu doći.' }, { id: 'p2', text: '😀 tačno' }, { id: 'p3', text: 'Uredno.' }];
  it('checks several blocks in one request; results by id with stable edit ids and UTF-16 offsets', async () => {
    const r = await make().checkBatch(items);
    expect(r.map((x) => [x.id, x.result.edits.map((e) => [e.original, e.replacement, e.start])])).toEqual([
      ['p1', [['Nemogu', 'Ne mogu', 0]]], ['p2', [['tačno', 'točno', 3]]], ['p3', []],
    ]);
    expect(r[0].result.edits[0].id).toBeTruthy();
    expect(calls).toHaveLength(1);
  });
  it('falls back to one check per block on an older croat (method not found)', async () => {
    const c = make(undefined, spawnWith('--no-batch'));
    const r = await c.checkBatch(items);
    expect(r.map((x) => [x.id, x.result.edits.length])).toEqual([['p1', 1], ['p2', 1], ['p3', 0]]);
    expect((await c.checkBatch([{ id: 'x', text: 'Nemogu' }]))[0].result.edits).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });
  it('cancel sends $/cancelRequest; croat\'s -32800 for it is ignored and the process stays usable', async () => {
    const c = make();
    const ctl = new AbortController();
    const p = c.checkBatch([{ id: 'h', text: 'HANG' }], ctl.signal);
    setTimeout(() => ctl.abort(), 20);
    await expect(p).rejects.toBeInstanceOf(CroatCancelled);
    expect((await c.checkBatch([{ id: 'n', text: 'Nemogu' }]))[0].result.edits).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });
  it('refuses an oversized or malformed batch before spawning', async () => {
    const c = make();
    await expect(c.checkBatch(Array.from({ length: 501 }, (_, i) => ({ id: String(i), text: 'a' })))).rejects.toBeInstanceOf(CroatError);
    await expect(c.checkBatch([{ id: 'a', text: 'x' }, { id: 'a', text: 'y' }])).rejects.toBeInstanceOf(CroatError);
    await expect(c.checkBatch([{ id: 'a', text: 'č'.repeat(20000) }])).rejects.toBeInstanceOf(CroatError);
    expect(await c.checkBatch([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('croatOffered (opt-out, binary-gated)', () => {
  it('binary missing, default settings → hidden', () => { expect(croatOffered(undefined, false)).toBe(false); expect(croatOffered(true, false)).toBe(false); });
  it('binary present, default settings → offered', () => { expect(croatOffered(undefined, true)).toBe(true); expect(croatOffered(true, true)).toBe(true); });
  it('opted out → hidden even with the binary', () => { expect(croatOffered(false, true)).toBe(false); });
});
