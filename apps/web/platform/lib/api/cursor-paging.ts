/**
 * Cursor paging for the Rust API's list endpoints
 * (`{ data, pagination: { totalCount, hasMore, cursor } }`).
 *
 * Pure helpers, shared by screens that walk a cursor-paged list: fetching every
 * page, and a Previous/Next stack of cursors for a pager.
 */

export interface CursorPage<T> {
  data: T[];
  pagination?: { totalCount?: number; hasMore?: boolean; cursor?: string | null };
}

/** Stops a runaway server from looping a screen forever (100 pages of 100 = 10 000 rows). */
export const MAX_PAGES = 100;

/** Fetches every page of a list, following `pagination.cursor` while `hasMore`. */
export async function fetchAllPages<T>(
  fetchPage: (cursor: string | undefined) => Promise<CursorPage<T>>,
): Promise<{ data: T[]; totalCount: number }> {
  const data: T[] = [];
  let cursor: string | undefined;
  let totalCount = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetchPage(cursor);
    data.push(...(result.data ?? []));
    totalCount = result.pagination?.totalCount ?? data.length;
    const next = result.pagination?.cursor;
    if (!result.pagination?.hasMore || !next || next === cursor) break;
    cursor = next;
  }
  return { data, totalCount: Math.max(totalCount, data.length) };
}

/**
 * Cursors of the pages visited so far; `cursors[i]` loads page `i`, the first is
 * `undefined` (the start of the list). The current page is the last entry.
 */
export type CursorStack = readonly (string | undefined)[];

export const FIRST_PAGE: CursorStack = [undefined];

export function currentCursor(stack: CursorStack): string | undefined {
  return stack[stack.length - 1];
}

export function pageIndex(stack: CursorStack): number {
  return stack.length - 1;
}

/** Next page: push the cursor the current page returned. Unchanged when there is none. */
export function goNext(stack: CursorStack, nextCursor: string | null | undefined): CursorStack {
  return nextCursor ? [...stack, nextCursor] : stack;
}

/** Previous page: pop. Unchanged on the first page. */
export function goPrevious(stack: CursorStack): CursorStack {
  return stack.length > 1 ? stack.slice(0, -1) : stack;
}

/** The "from–to" of the page on screen (1-based, inclusive); `from` is 0 for an empty list. */
export function pageRange(
  stack: CursorStack,
  pageSize: number,
  shown: number,
): { from: number; to: number } {
  if (shown <= 0) return { from: 0, to: 0 };
  const from = pageIndex(stack) * pageSize + 1;
  return { from, to: from + shown - 1 };
}
