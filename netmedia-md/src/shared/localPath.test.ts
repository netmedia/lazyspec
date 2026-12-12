import { describe, expect, it } from 'vitest';
import { isUnsafeLocalPath } from './localPath';

describe('isUnsafeLocalPath', () => {
  it('rejects backslashes and network paths', () => {
    expect(isUnsafeLocalPath('/\\host\\share\\a.md')).toBe(true);
    expect(isUnsafeLocalPath('..\\..\\x.md')).toBe(true);
    expect(isUnsafeLocalPath('//host/share/a.md')).toBe(true);
  });
  it('accepts normal paths', () => {
    expect(isUnsafeLocalPath('notes/a.md')).toBe(false);
    expect(isUnsafeLocalPath('/Users/me/a.md')).toBe(false);
    expect(isUnsafeLocalPath('../a.md')).toBe(false);
  });
});
