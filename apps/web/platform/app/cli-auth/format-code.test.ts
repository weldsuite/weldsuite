import { describe, expect, it } from 'vitest';
import { formatCliCode } from './format-code';

describe('formatCliCode', () => {
  it('shows the code the way the terminal does', () => {
    expect(formatCliCode('abcdef12')).toBe('ABCD-EF12');
    expect(formatCliCode(' abcd ef12 ')).toBe('ABCD-EF12');
    expect(formatCliCode('ABCD-EF12')).toBe('ABCD-EF12');
  });

  it('keeps a partial code as typed and drops what does not fit', () => {
    expect(formatCliCode('ab')).toBe('AB');
    expect(formatCliCode('abcd')).toBe('ABCD');
    expect(formatCliCode('abcde')).toBe('ABCD-E');
    expect(formatCliCode('abcd-ef12-xyz')).toBe('ABCD-EF12');
    expect(formatCliCode('')).toBe('');
  });
});
