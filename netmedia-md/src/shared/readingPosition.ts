// Validate the compact reading anchor at storage and message boundaries.
import { MAX_BYTES, type ReadingPosition } from '../protocol';

export function isReadingPosition(value: unknown): value is ReadingPosition {
  if (!value || typeof value !== 'object') return false;
  const { block, fingerprint, offset } = value as Record<string, unknown>;
  return typeof block === 'number' && Number.isInteger(block) && block >= 0 && block <= MAX_BYTES
    && typeof fingerprint === 'number' && Number.isInteger(fingerprint) && fingerprint >= 0 && fingerprint <= 0xffffffff
    && typeof offset === 'number' && Number.isInteger(offset) && Math.abs(offset) <= 16_000_000;
}
