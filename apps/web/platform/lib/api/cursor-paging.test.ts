import { describe, it, expect, vi } from 'vitest';
import {
  FIRST_PAGE,
  currentCursor,
  fetchAllPages,
  goNext,
  goPrevious,
  pageIndex,
  pageRange,
  MAX_PAGES,
} from './cursor-paging';

describe('fetchAllPages', () => {
  it('follows the cursor until hasMore is false', async () => {
    const fetchPage = vi.fn(async (cursor: string | undefined) => {
      if (!cursor) return { data: [1, 2], pagination: { totalCount: 5, hasMore: true, cursor: 'a' } };
      if (cursor === 'a') return { data: [3, 4], pagination: { totalCount: 5, hasMore: true, cursor: 'b' } };
      return { data: [5], pagination: { totalCount: 5, hasMore: false, cursor: null } };
    });
    const result = await fetchAllPages(fetchPage);
    expect(result).toEqual({ data: [1, 2, 3, 4, 5], totalCount: 5 });
    expect(fetchPage.mock.calls.map(([c]) => c)).toEqual([undefined, 'a', 'b']);
  });

  it('stops when hasMore is set but no new cursor comes back', async () => {
    const fetchPage = vi.fn(async () => ({ data: [1], pagination: { totalCount: 9, hasMore: true, cursor: 'same' } }));
    const result = await fetchAllPages(fetchPage);
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(result.data).toEqual([1, 1]);
  });

  it('handles a response without pagination', async () => {
    expect(await fetchAllPages(async () => ({ data: ['x'] }))).toEqual({ data: ['x'], totalCount: 1 });
  });

  it('never loops past the page cap', async () => {
    let n = 0;
    const fetchPage = vi.fn(async () => ({ data: [n], pagination: { hasMore: true, cursor: `c${++n}` } }));
    await fetchAllPages(fetchPage);
    expect(fetchPage).toHaveBeenCalledTimes(MAX_PAGES);
  });
});

describe('cursor stack', () => {
  it('walks forward and back', () => {
    let stack = FIRST_PAGE;
    expect(currentCursor(stack)).toBeUndefined();
    stack = goNext(stack, 'c1');
    stack = goNext(stack, 'c2');
    expect(pageIndex(stack)).toBe(2);
    expect(currentCursor(stack)).toBe('c2');
    stack = goPrevious(stack);
    expect(currentCursor(stack)).toBe('c1');
    stack = goPrevious(goPrevious(stack));
    expect(stack).toEqual(FIRST_PAGE);
  });

  it('does not move next without a cursor', () => {
    expect(goNext(FIRST_PAGE, null)).toBe(FIRST_PAGE);
  });
});

describe('pageRange', () => {
  it('counts from the first row of the page', () => {
    expect(pageRange(FIRST_PAGE, 25, 25)).toEqual({ from: 1, to: 25 });
    expect(pageRange(goNext(FIRST_PAGE, 'c'), 25, 7)).toEqual({ from: 26, to: 32 });
  });

  it('is 0-0 for an empty page', () => {
    expect(pageRange(FIRST_PAGE, 25, 0)).toEqual({ from: 0, to: 0 });
  });
});
