// Tests for makeId: slugging, Croatian diacritics, length cut, reserved words, collisions.
import { describe, expect, it } from 'vitest';
import { makeId } from './nodeIds';

const none = new Set<string>();

describe('makeId', () => {
  it('makes snake_case from a label', () => {
    expect(makeId('Ship goods', none)).toBe('ship_goods');
    expect(makeId('  Hello,   World!! ', none)).toBe('hello_world');
  });
  it('handles Croatian letters', () => {
    expect(makeId('Čekaj odobrenje šefa', none)).toBe('cekaj_odobrenje_sefa');
    expect(makeId('Đak', none)).toBe('djak');
    expect(makeId('đurđevak', none)).toBe('djurdjevak');
  });
  it('prefixes ids that do not start with a letter', () => {
    expect(makeId('2nd step', none)).toBe('n_2nd_step');
  });
  it('falls back to step for empty slugs', () => {
    expect(makeId('', none)).toBe('step');
    expect(makeId('???', none)).toBe('step');
  });
  it('cuts at a word boundary within 24 chars', () => {
    const id = makeId('Verify the customer identity documents', none);
    expect(id).toBe('verify_the_customer');
    expect(id.length).toBeLessThanOrEqual(24);
    expect(makeId('a'.repeat(40), none)).toBe('a'.repeat(24));
  });
  it('avoids reserved words', () => {
    expect(makeId('End', none)).toBe('end_2');
    expect(makeId('Subgraph', none)).toBe('subgraph_2');
    expect(makeId('x', none)).toBe('x_2');
    expect(makeId('o', none)).toBe('o_2');
    expect(makeId('Default', none)).toBe('default_2');
  });
  it('avoids taken ids', () => {
    expect(makeId('Start', new Set(['start']))).toBe('start_2');
    expect(makeId('Start', new Set(['start', 'start_2']))).toBe('start_3');
  });
});
