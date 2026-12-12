// Keep a bounded, workspace-local history of where readers left off.
import type { Memento } from 'vscode';
import type { ReadingPosition } from '../protocol';
import { isReadingPosition } from '../shared/readingPosition';

const STORAGE_KEY = 'mdEditor.readingPositions';
const LIMIT = 200;

export function readingPositions(state: Memento): {
  get(uri: string): ReadingPosition | undefined;
  save(uri: string, position: ReadingPosition): Promise<void>;
} {
  const positions = new Map<string, ReadingPosition>();
  const stored = state.get<unknown>(STORAGE_KEY);
  if (Array.isArray(stored)) {
    for (const pair of stored.slice(-LIMIT)) {
      if (Array.isArray(pair) && typeof pair[0] === 'string' && isReadingPosition(pair[1])) {
        positions.set(pair[0], pair[1]);
      }
    }
  }
  return {
    get: (uri) => positions.get(uri),
    async save(uri, position) {
      const current = positions.get(uri);
      if (current?.block === position.block && current.fingerprint === position.fingerprint && current.offset === position.offset) return;
      positions.delete(uri);
      positions.set(uri, position);
      const oldest = positions.keys().next().value;
      if (positions.size > LIMIT && oldest !== undefined) positions.delete(oldest);
      try {
        await state.update(STORAGE_KEY, [...positions]);
      } catch {
        // Keep the position available in this window if VS Code cannot persist it.
      }
    },
  };
}
