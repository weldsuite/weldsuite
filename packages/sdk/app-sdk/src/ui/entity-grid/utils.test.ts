import { describe, expect, it } from 'vitest';
import { formatDisplayValue, nextSort, toggled, without } from './utils';

describe('grid state helpers', () => {
  it('cycles a column through ascending, descending and unsorted', () => {
    const asc = nextSort({ field: null, direction: null }, 'name');
    expect(asc).toEqual({ field: 'name', direction: 'asc' });
    const desc = nextSort(asc, 'name');
    expect(desc).toEqual({ field: 'name', direction: 'desc' });
    expect(nextSort(desc, 'name')).toEqual({ field: null, direction: null });
    // Another column starts again at ascending.
    expect(nextSort(desc, 'email')).toEqual({ field: 'email', direction: 'asc' });
  });

  it('toggles a row in the selection without changing the old set', () => {
    const before = new Set(['a']);
    expect([...toggled(before, 'b')]).toEqual(['a', 'b']);
    expect([...toggled(before, 'a')]).toEqual([]);
    expect([...before]).toEqual(['a']);
  });

  it('drops one record from the optimistic edits', () => {
    expect(without({ a: { x: 1 }, b: { y: 2 } }, 'a')).toEqual({ b: { y: 2 } });
    expect(without({ a: 1 }, 'missing')).toEqual({ a: 1 });
  });

  it('leaves an empty value empty', () => {
    expect(formatDisplayValue('text', null)).toBe('');
    expect(formatDisplayValue('text', '')).toBe('');
    expect(formatDisplayValue('currency', 12)).toBe('12.00');
  });
});
