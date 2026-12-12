// Croatian proofreading client: one lazily spawned `croat serve --stdio` per window, JSON-RPC 2.0 with LSP
// Content-Length framing (`croat/check {text}`, and `croat/checkBatch {items}` for live mode, falling back to one check per
// item on an older croat). Cancel sends `$/cancelRequest` (croat drops a queued request with -32800). Text travels over stdin only, never argv, and is never logged.
// No vscode import, so it is unit-tested against a fake croat (test/croat.test.ts). Results are validated here:
// croat's answer is untrusted until its edits match the text that was sent.
import { spawn as nodeSpawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { CROAT_BATCH_MAX_BYTES, CROAT_BATCH_MAX_ITEMS, CROAT_MAX_BYTES } from '../protocol';
import type { CroatEdit, CroatLiveItem, CroatLiveResult, CroatResult, CroatVariant } from '../protocol';

/** JSON-RPC codes croat answers with: unknown method (an older croat), request cancelled while queued. */
const METHOD_NOT_FOUND = -32601;
const REQUEST_CANCELLED = -32800;

export class CroatError extends Error {
  constructor(message: string, readonly code?: number) { super(message); }
}
export class CroatCancelled extends Error {}

export interface CroatOptions {
  /** Absolute path of the croat binary. */
  path: string;
  /** Per-request timeout; the process is killed and respawned on the next request. Default 30 s. */
  timeoutMs?: number;
  spawn?: typeof nodeSpawn;
}

interface Pending {
  /** Validates the raw result against what was sent. */
  parse: (raw: unknown) => unknown;
  resolve: (r: any) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  off?: () => void;
  /** The process this request was written to: only its exit fails it. */
  proc: ChildProcessWithoutNullStreams;
}

/** `~` and `~/…` → the home folder (settings hold the portable form). */
export const expandHome = (p: string, home: string) => (p === '~' ? home : p.startsWith('~/') ? home + p.slice(1) : p);

/** Encode one JSON-RPC message with LSP framing. */
export const frame = (msg: unknown): Buffer => {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
};

/** Incremental LSP frame reader: feed chunks, get whole JSON bodies. A malformed header drops the buffer. */
export class FrameReader {
  private buf = Buffer.alloc(0);
  push(chunk: Buffer): unknown[] {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out: unknown[] = [];
    for (;;) {
      const end = this.buf.indexOf('\r\n\r\n');
      if (end < 0) break;
      const m = /^content-length:\s*(\d+)/im.exec(this.buf.subarray(0, end).toString('ascii'));
      if (!m) { this.buf = Buffer.alloc(0); break; }
      const len = Number(m[1]);
      if (this.buf.length < end + 4 + len) break;
      const body = this.buf.subarray(end + 4, end + 4 + len).toString('utf8');
      this.buf = this.buf.subarray(end + 4 + len);
      try { out.push(JSON.parse(body)); } catch { /* skip a corrupt body, keep the stream */ }
    }
    return out;
  }
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** Keep only edits that match `input` exactly (UTF-16 offsets, sorted, no overlap); variants are informational. */
export function validateResult(raw: unknown, input: string): CroatResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const edits: CroatEdit[] = [];
  const list = Array.isArray(r.edits) ? r.edits : [];
  let last = 0;
  for (const e of [...list].sort((a: any, b: any) => (a?.start ?? 0) - (b?.start ?? 0))) {
    const { start, end, original, replacement, kind } = (e ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(start) || !Number.isInteger(end) || typeof original !== 'string' || typeof replacement !== 'string') continue;
    const s = start as number, t = end as number;
    if (s < last || t < s || t > input.length || input.slice(s, t) !== original || original === replacement) continue;
    const id = str((e as Record<string, unknown>).id);
    edits.push({ start: s, end: t, original, replacement, kind: str(kind) ?? 'edit', ...(id ? { id } : {}) });
    last = t;
  }
  const variants: CroatVariant[] = [];
  for (const v of Array.isArray(r.variants) ? r.variants : []) {
    const word = str(v?.word) ?? str(v?.original), kind = str(v?.kind);
    if (!word || !kind) continue;
    const out: CroatVariant = { word, kind, suggestion: str(v?.suggestion) ?? str(v?.replacement) };
    // offsets are kept only when they point at `word` in the input (live mode underlines them)
    if (Number.isInteger(v?.start) && Number.isInteger(v?.end) && input.slice(v.start, v.end) === word) { out.start = v.start; out.end = v.end; }
    variants.push(out);
  }
  return { edits, variants };
}

/** One validated result per sent item, matched by `id` (unknown or repeated ids are dropped). */
export function validateBatch(raw: unknown, items: CroatLiveItem[]): CroatLiveResult[] {
  const texts = new Map(items.map((i) => [i.id, i.text]));
  const list = raw && typeof raw === 'object' && Array.isArray((raw as any).results) ? (raw as any).results as unknown[] : [];
  const out: CroatLiveResult[] = [];
  for (const r of list) {
    const id = str((r as any)?.id);
    const text = id === undefined ? undefined : texts.get(id);
    if (text === undefined) continue;
    texts.delete(id!);
    out.push({ id: id!, result: validateResult(r, text) });
  }
  return out;
}

export class CroatClient {
  private proc?: ChildProcessWithoutNullStreams;
  private reader = new FrameReader();
  private pending = new Map<number, Pending>();
  private seq = 0;
  /** This croat answered `croat/checkBatch` with "method not found": check items one by one. */
  private noBatch = false;

  constructor(private readonly opts: CroatOptions) {}

  /** Proofread `text`. Rejects with CroatCancelled (aborted) or CroatError (everything else). */
  check(text: string, signal?: AbortSignal): Promise<CroatResult> {
    if (Buffer.byteLength(text) > CROAT_MAX_BYTES) return Promise.reject(new CroatError('The text is too long to proofread at once. Select less.'));
    return this.request('croat/check', { text }, (raw) => validateResult(raw, text), signal);
  }

  /** Proofread several blocks in one request (live mode). Results come back by item id; missing ones were not answered. */
  async checkBatch(items: CroatLiveItem[], signal?: AbortSignal): Promise<CroatLiveResult[]> {
    let bytes = 0;
    for (const i of items) { const b = Buffer.byteLength(i.text); if (b > CROAT_MAX_BYTES) throw new CroatError('A block is too long to proofread.'); bytes += b; }
    if (items.length > CROAT_BATCH_MAX_ITEMS || bytes > CROAT_BATCH_MAX_BYTES || new Set(items.map((i) => i.id)).size !== items.length) throw new CroatError('Invalid proofreading batch.');
    if (!items.length) return [];
    if (!this.noBatch) {
      // a batch may need the model for several sentences: its timeout grows with its size (capped)
      const ms = Math.min(180000, (this.opts.timeoutMs ?? 30000) + 1500 * items.length);
      try { return await this.request('croat/checkBatch', { items }, (raw) => validateBatch(raw, items), signal, ms); } catch (e) {
        if (!(e instanceof CroatError && e.code === METHOD_NOT_FOUND)) throw e;
        this.noBatch = true; // an older croat: same results, one request per block
      }
    }
    const out: CroatLiveResult[] = [];
    for (const i of items) out.push({ id: i.id, result: await this.check(i.text, signal) });
    return out;
  }

  private request<T>(method: string, params: unknown, parse: (raw: unknown) => T, signal?: AbortSignal, timeoutMs = this.opts.timeoutMs ?? 30000): Promise<T> {
    if (signal?.aborted) return Promise.reject(new CroatCancelled());
    let proc: ChildProcessWithoutNullStreams;
    try { proc = this.start(); } catch { return Promise.reject(new CroatError('croat could not be started.')); }
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settle(id, new CroatError('croat did not answer in time.'));
        this.kill(); // a stuck request would block the next ones: start fresh
      }, timeoutMs);
      const p: Pending = { parse, resolve, reject, timer, proc };
      if (signal) {
        const onAbort = () => {
          if (!this.pending.has(id)) return;
          this.settle(id, new CroatCancelled());
          this.send(proc, { jsonrpc: '2.0', method: '$/cancelRequest', params: { id } }); // LSP cancel; a late answer is ignored
        };
        signal.addEventListener('abort', onAbort, { once: true });
        p.off = () => signal.removeEventListener('abort', onAbort);
      }
      this.pending.set(id, p);
      this.send(proc, { jsonrpc: '2.0', id, method, params });
    });
  }

  /** Stop the process (window close, deactivate, settings change). Pending requests fail. */
  dispose() { this.kill(); }

  private start(): ChildProcessWithoutNullStreams {
    if (this.proc) return this.proc;
    // Absolute path, no shell, fixed argv: user text never reaches the command line.
    const proc = (this.opts.spawn ?? nodeSpawn)(this.opts.path, ['serve', '--stdio'], { stdio: ['pipe', 'pipe', 'pipe'], shell: false }) as ChildProcessWithoutNullStreams;
    this.proc = proc;
    this.reader = new FrameReader();
    proc.stdout.on('data', (c: Buffer) => { for (const m of this.reader.push(c)) this.onMessage(m); });
    proc.stderr.on('data', () => {}); // drained, never read or logged: it may echo input
    proc.stdin.on('error', () => {});
    const gone = (why: string) => {
      if (this.proc === proc) this.proc = undefined;
      for (const [id, p] of [...this.pending]) if (p.proc === proc) this.settle(id, new CroatError(why));
    };
    proc.on('error', () => gone('croat could not be started.'));
    proc.on('exit', () => gone('croat stopped unexpectedly.'));
    return proc;
  }

  private send(proc: ChildProcessWithoutNullStreams, msg: unknown) {
    if (proc.stdin.writable) proc.stdin.write(frame(msg));
  }

  private onMessage(m: any) {
    const p = typeof m?.id === 'number' ? this.pending.get(m.id) : undefined;
    if (!p) return; // notifications (diagnostics, status) and cancelled requests
    if (m.error) {
      const code = typeof m.error.code === 'number' ? m.error.code : undefined;
      // its message may quote the text: never surfaced
      return this.settle(m.id, code === REQUEST_CANCELLED ? new CroatCancelled() : new CroatError('croat could not proofread this text.', code));
    }
    this.settle(m.id, undefined, p.parse(m.result));
  }

  private settle(id: number, err?: Error, result?: unknown) {
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    p.off?.();
    if (err) p.reject(err); else p.resolve(result);
  }

  private kill() {
    const proc = this.proc;
    this.proc = undefined;
    for (const id of [...this.pending.keys()]) this.settle(id, new CroatError('croat stopped.'));
    if (proc) { try { proc.stdin.end(); } catch { /* already closed */ } proc.kill('SIGTERM'); }
  }
}

/** Whether the editor offers croat: on by default (opt-out setting) and only when the binary exists. */
export function croatOffered(enabledSetting: boolean | undefined, binaryUsable: boolean): boolean {
  return (enabledSetting ?? true) && binaryUsable;
}
