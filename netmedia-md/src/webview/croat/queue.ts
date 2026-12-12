// Live croat scheduling, with every side effect injected (so it is unit-tested with fake timers): debounce ~800 ms after
// the last change, then one pass = render what the cache already knows + queue the blocks without a result (visible first).
// Requests are serialized (one batch in flight); an in-flight batch whose blocks all changed again is cancelled (the host
// sends croat `$/cancelRequest`). Results are cached by block text hash (LRU), so undo, retyping or a moved block costs
// nothing. A failed request stops the pump until the next change: never a retry loop.
import type { CroatLiveItem, CroatResult } from '../../protocol';
import type { CroatLiveReply } from './transport';
import type { ProofUnit } from './units';
import { isStale, nextBatch, pendingChecks } from './units';

export const LIVE_DELAY = 800;
/** Small batches keep a user's fresh edit from waiting behind a long background batch (croat checks serially). */
export const BATCH_ITEMS = 40;
export const BATCH_BYTES = 48 * 1024;
const CACHE_MAX = 4000;
const NOTHING: CroatResult = { edits: [], variants: [] };

export interface LiveDeps {
  /** The document's proofread units now. */
  units(): ProofUnit[];
  /** Document range on screen, if known. */
  visible(): { from: number; to: number } | undefined;
  send(items: CroatLiveItem[]): { reply: Promise<CroatLiveReply>; cancel: () => void };
  /** Redraw the findings from the cache. */
  render(): void;
  /** Run `fn` when the page is idle (the next batch). */
  idle(fn: () => void): void;
}

export class LiveQueue {
  readonly cache = new Map<string, CroatResult>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: CroatLiveItem[] = [];
  private inflight: { ids: string[]; cancel: () => void } | undefined;
  private failed = false;
  private stopped = false;

  constructor(private readonly deps: LiveDeps, private readonly delay = LIVE_DELAY) {}

  /** The document changed: pass again `ms` after the last call. */
  touch(ms = this.delay) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.pass(), ms);
  }

  pass() {
    this.timer = undefined;
    if (this.stopped) return;
    this.failed = false;
    const units = this.deps.units();
    this.deps.render();
    if (this.inflight && isStale(this.inflight.ids, units)) {
      this.inflight.cancel();
      this.inflight = undefined;
    }
    const asked = new Set(this.inflight?.ids);
    this.pending = pendingChecks(units, (h) => this.cache.has(h) || asked.has(h), this.deps.visible());
    this.pump();
  }

  private pump() {
    if (this.stopped || this.failed || this.inflight) return;
    this.pending = this.pending.filter((i) => !this.cache.has(i.id));
    const batch = nextBatch(this.pending, BATCH_ITEMS, BATCH_BYTES);
    if (!batch.length) return;
    const { reply, cancel } = this.deps.send(batch);
    const me = { ids: batch.map((b) => b.id), cancel };
    this.inflight = me;
    void reply.then((r) => {
      if (this.inflight !== me) return; // cancelled or superseded: a late answer is ignored
      this.inflight = undefined;
      if (this.stopped || r.cancelled) return;
      if (r.error || !r.results) { this.failed = true; return; }
      const got = new Map(r.results.map((x) => [x.id, x.result]));
      for (const id of me.ids) this.remember(id, got.get(id) ?? NOTHING); // unanswered: not asked again until it changes
      this.deps.render();
      this.deps.idle(() => this.pump());
    });
  }

  private remember(hash: string, result: CroatResult) {
    this.cache.delete(hash);
    this.cache.set(hash, result);
    if (this.cache.size > CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
  }

  /** Live mode back on: check the document again soon. */
  resume(ms = 0) {
    this.stopped = false;
    this.touch(ms);
  }

  /** Live mode off or the view closed: cancel everything (the cache is kept for `resume`). */
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.inflight?.cancel();
    this.inflight = undefined;
    this.pending = [];
  }
}
