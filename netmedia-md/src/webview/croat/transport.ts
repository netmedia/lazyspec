// Standalone Croat transport retained for source-only tests. Word View does not import it.
import type { CroatLiveItem, CroatLiveResult, CroatResult, HostMessage, WebviewMessage } from '../../protocol';
import { post } from '../bridge';

let req = 0;
const waiters = new Map<number, (reply: any) => void>();

/** Croatian proofreading (croat): `cancel()` tells the host to stop; the promise then resolves with `cancelled`. */
export interface CroatReply { result?: CroatResult; error?: string; cancelled?: boolean }
export interface CroatLiveReply { results?: CroatLiveResult[]; error?: string; cancelled?: boolean }
export interface Cancellable<T> { reply: Promise<T>; cancel: () => void }

function croatRequest<T extends { error?: string; cancelled?: boolean }>(msg: (id: number) => WebviewMessage, ms: number): Cancellable<T> {
  const id = ++req;
  const reply = new Promise<T>((resolve) => {
    const t = setTimeout(() => { waiters.delete(id); resolve({ error: 'croat did not answer in time.' } as T); }, ms);
    waiters.set(id, (v: T) => { clearTimeout(t); waiters.delete(id); resolve(v); });
    post(msg(id));
  });
  return { reply, cancel: () => { if (!waiters.has(id)) return; waiters.get(id)!({ cancelled: true }); post({ type: 'croatCancel', requestId: id }); } };
}

export const proofreadCroatian = (text: string) => croatRequest<CroatReply>((id) => ({ type: 'croat', requestId: id, text }), 60000);
/** Live mode: one batch of blocks (the host's own timeout grows with the batch, up to 3 min). */
export const proofreadLive = (items: CroatLiveItem[]) => croatRequest<CroatLiveReply>((id) => ({ type: 'croatLive', requestId: id, items }), 200000);

window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
  const m = event.data;
  if (m?.type === 'croatResult') waiters.get(m.requestId)?.({ result: m.result, error: m.error, cancelled: m.cancelled });
  if (m?.type === 'croatLiveResult') waiters.get(m.requestId)?.({ results: m.results, error: m.error, cancelled: m.cancelled });
});
