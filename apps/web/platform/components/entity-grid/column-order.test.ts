import { beforeEach, describe, expect, it } from 'vitest';
import { applyColumnOrder, readStoredColumnOrder, writeStoredColumnOrder } from './column-order';

beforeEach(() => localStorage.clear());

describe('the stored column order', () => {
  it('is kept per table', () => {
    writeStoredColumnOrder('company', ['b', 'a']);
    expect(readStoredColumnOrder('company')).toEqual(['b', 'a']);
    expect(readStoredColumnOrder('person')).toBeNull();
  });

  it('is ignored when it is not a list of columns', () => {
    localStorage.setItem('weldsuite:grid-column-order:company', '{oops');
    expect(readStoredColumnOrder('company')).toBeNull();
    localStorage.setItem('weldsuite:grid-column-order:company', '[1]');
    expect(readStoredColumnOrder('company')).toBeNull();
  });

  it('puts a new column behind the one it follows, or first', () => {
    const columns = ['new1', 'a', 'b', 'new2', 'c'].map((id) => ({ id }));
    expect(applyColumnOrder(columns, ['c', 'b', 'a', 'gone']).map((c) => c.id)).toEqual(['new1', 'c', 'b', 'new2', 'a']);
    expect(applyColumnOrder(columns, null)).toBe(columns);
  });
});
