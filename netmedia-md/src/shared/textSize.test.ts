// Tests for the text size steps (shared/textSize.ts) and path segments (shared/docPath.ts).
import { describe, it, expect } from 'vitest';
import { effectiveTextSize, resetTarget, stepTextSize, TEXT_SIZE_MAX, TEXT_SIZE_MIN } from './textSize';
import { pathSegments } from './docPath';

describe('effectiveTextSize', () => {
  it('uses the setting when set', () => expect(effectiveTextSize(22, 14)).toBe(22));
  it('follows the editor font x1.2 when 0, never below 17', () => {
    expect(effectiveTextSize(0, 14)).toBe(17);
    expect(effectiveTextSize(0, 20)).toBe(24);
    expect(effectiveTextSize(0, 10)).toBe(17);
  });
});

describe('stepTextSize', () => {
  it('steps by 2 and clamps', () => {
    expect(stepTextSize(18, 1)).toBe(20);
    expect(stepTextSize(18, -1)).toBe(16);
    expect(stepTextSize(TEXT_SIZE_MAX, 1)).toBe(TEXT_SIZE_MAX);
    expect(stepTextSize(TEXT_SIZE_MIN, -1)).toBe(TEXT_SIZE_MIN);
    expect(stepTextSize(13, -1)).toBe(12);
  });
});

describe('pathSegments', () => {
  it('splits a relative path', () => expect(pathSegments('openspec/changes/x/proposal.md')).toEqual(['openspec', 'changes', 'x', 'proposal.md']));
  it('handles a bare name and empty input', () => {
    expect(pathSegments('a.md')).toEqual(['a.md']);
    expect(pathSegments('')).toEqual([]);
  });
});

describe('resetTarget', () => {
  it('prefers workspace, then user, else nothing', () => {
    expect(resetTarget({ workspaceValue: 20, globalValue: 24 })).toBe('workspace');
    expect(resetTarget({ globalValue: 24 })).toBe('global');
    expect(resetTarget({})).toBeUndefined();
    expect(resetTarget(undefined)).toBeUndefined();
  });
});
